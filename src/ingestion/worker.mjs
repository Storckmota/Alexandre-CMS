/**
 * The worker: real credentials, real clients, the same pure core.
 *
 * There are two ways a job can be run — a Sanity Function reacting to the
 * document entering `queued`, and this, a Node process that reads the queue
 * and drains it — and they share every rule between them. Both assemble the
 * effects here and call `runIngestionJob`. Neither contains a decision of its
 * own, which is the point: a difference between "how it runs in production"
 * and "how it runs when someone runs it by hand" is a difference nobody would
 * find until it mattered.
 *
 * The Function is the intended trigger. This exists because it also has to
 * work when the Function does not — an unavailable feature, a deploy that has
 * not happened, a job that needs re-running while somebody watches.
 */

import {createHash} from 'node:crypto'

import {
  createIngestionEffects,
  createSanityWriteClient,
  QUEUED_JOBS_QUERY,
  readSanityConfig,
  STALE_JOBS_QUERY,
} from '../integrations/sanity-writer.mjs'
import {requeuePatch} from './recovery.mjs'
import {createArticleWriter} from '../integrations/openai-article.mjs'
import {createImageDescriber} from '../integrations/openai-vision.mjs'
import {createInstagramClient} from '../integrations/instagram-client.mjs'
import {createTranscriber} from '../integrations/openai-transcribe.mjs'
import {describeToken, readInstagramConfig} from '../integrations/instagram-auth.mjs'
import {describeKey, readOpenAiConfig} from '../integrations/openai.mjs'
import {OUTCOME, runIngestionJob} from './pipeline.mjs'
import {safeLogger} from './redact.mjs'
import {IN_FLIGHT_STATUSES, STATUS} from './states.mjs'
import {autoPublishEnabled} from './auto-publish.mjs'

const sha256 = (value) => createHash('sha256').update(value).digest('hex')

/**
 * Everything needed to run a job, assembled from the environment.
 *
 * Returns the readiness of each integration separately, because they fail
 * independently and the useful message is which one is missing — not "it is
 * not configured".
 */
export function buildWorkerContext({env = process.env, fetchImpl = globalThis.fetch, logger = safeLogger(console)} = {}) {
  const sanity = readSanityConfig(env)
  if (!sanity.configured) {
    return {ready: false, missing: sanity.missing, sanity}
  }

  const client = createSanityWriteClient(sanity)
  const instagram = createInstagramClient({env, fetchImpl, logger})
  const transcriber = createTranscriber({env, fetchImpl, logger})
  const articleWriter = createArticleWriter({env, fetchImpl, logger})
  const imageDescriber = createImageDescriber({env, fetchImpl, logger})

  return {
    ready: articleWriter.configured,
    missing: articleWriter.configured ? [] : ['OPENAI_API_KEY'],
    client,
    instagram,
    transcriber,
    articleWriter,
    imageDescriber,
    logger,
    autoPublish: autoPublishEnabled(env),
    effects: createIngestionEffects({
      client,
      instagram,
      transcriber,
      articleWriter,
      imageDescriber,
      fetchImpl,
      logger,
    }),
  }
}

/** A one-line summary of what is wired up, with no secret in it. */
export function describeEnvironment(env = process.env) {
  const sanity = readSanityConfig(env)
  const instagram = readInstagramConfig(env)
  const openai = readOpenAiConfig(env)

  return {
    sanity: sanity.configured ? `${sanity.projectId}/${sanity.dataset}` : `missing ${sanity.missing.join(', ')}`,
    sanityWriteToken: describeKey(env.SANITY_WRITE_TOKEN),
    openai: describeKey(env.OPENAI_API_KEY),
    transcribeModel: openai.transcribeModel ?? '(no key)',
    articleModel: openai.articleModel ?? '(no key)',
    instagram: instagram.configured ? `user ${instagram.userId} on ${instagram.apiVersion}` : `missing ${instagram.missing.join(', ')}`,
    instagramToken: describeToken(env.IG_ACCESS_TOKEN),
    deployHook: env.VERCEL_DEPLOY_HOOK ? 'set' : 'not set',
  }
}

/**
 * Run one job by id.
 *
 * Reads the document first: the pipeline needs the revision it is going to
 * condition its claim on, and reading it here rather than trusting an event
 * payload means the claim is conditioned on what is actually stored.
 */
export async function processJobById({context, id, options}) {
  const job = await context.client.getDocument(id)
  if (!job) {
    context.logger.warn(`ingestion ${id}: no such job`)
    return {outcome: OUTCOME.SKIPPED, reason: 'not-found'}
  }

  return runIngestionJob({
    job,
    effects: context.effects,
    sha256,
    logger: context.logger,
    options: {autoPublish: context.autoPublish === true, ...options},
  })
}

/**
 * Drain the queue.
 *
 * Sequential, not parallel. Two jobs at once would double the peak spend on
 * transcription and generation for an editor who submits one thing at a time,
 * and the failure mode of a parallel worker — several jobs half-run when the
 * process dies — is worse than the failure mode of a slow one.
 */
export async function processQueue({context, limit = 5, options} = {}) {
  const jobs = await context.client.fetch(QUEUED_JOBS_QUERY, {limit})
  const results = []

  for (const job of jobs) {
    results.push({
      id: job._id,
      ...(await runIngestionJob({
        job,
        effects: context.effects,
        sha256,
        logger: context.logger,
        options: {autoPublish: context.autoPublish === true, ...options},
      })),
    })
  }

  return results
}

/**
 * Jobs whose run never finished.
 *
 * Reported, not repaired. A job that has been `generating` for an hour is
 * either a very slow model or a process that died, and guessing wrong means
 * paying for an expensive job twice. A person decides.
 */
export async function findStaleJobs({context, olderThanMinutes = 30} = {}) {
  const before = new Date(Date.now() - olderThanMinutes * 60_000).toISOString()
  // The in-flight list comes from the state machine rather than being spelled
  // out in the query, so a status added there cannot be forgotten here — which
  // would leave a whole class of job stuck with nothing reporting it.
  return context.client.fetch(STALE_JOBS_QUERY, {before, inFlight: [...IN_FLIGHT_STATUSES]})
}

/**
 * Put a job back in the queue. Explicit, one at a time, and conditional.
 *
 * ---------------------------------------------------------------------------
 * How an abandoned lock is recovered, and why it is not recovered on a timer
 * ---------------------------------------------------------------------------
 * A job stuck in `generating` is one of two things: a worker that died holding
 * the lock, or a model that is taking a long time. They look identical from
 * outside, and the two mistakes are not symmetrical — releasing a live lock
 * means two workers writing one article and paying twice for it, while leaving
 * a dead one means a job that waits until somebody looks. So nothing sweeps on
 * a timer; `--stale` lists them and a person decides.
 *
 * The decision is then made safe by three things rather than by care:
 *
 *   THE WRITE IS CONDITIONAL. `ifRevisionId` is the revision as read a moment
 *   ago. A worker that is still alive is still patching progress onto the
 *   document, so its revision has moved and this write is refused — the
 *   recovery cannot take a lock away from a run that still holds it.
 *
 *   THE LOCK MUST BE OLD. A job locked within `minimumLockAgeMinutes` is
 *   refused outright, so "it is only been thirty seconds" cannot be answered
 *   with a requeue.
 *
 *   THE WORK IS NOT REDONE. Even when a recovery is right, the new run reads
 *   back the transcript and the generation the dead one checkpointed, so the
 *   recovered job costs a write rather than a whole article.
 *
 * @returns {{requeued: boolean, reason?: string}}
 */
export async function requeueJob({context, id} = {}) {
  const job = await context.client.getDocument(id)
  if (!job) return {requeued:false,reason:'not-found'}
  let patch
  try { patch = requeuePatch(job, {recover: IN_FLIGHT_STATUSES.includes(job.status)}) }
  catch { return {requeued:false,reason:'not-safe'} }
  try {
    await context.client.patch(id).ifRevisionId(patch.ifRevisionId).set(patch.set).unset(patch.unset).commit()
    return {requeued:true}
  } catch (error) {
    if (error?.statusCode === 409) return {requeued:false,reason:'still-running'}
    throw error
  }
}
