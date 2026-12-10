/**
 * Every write this project makes to Sanity, in one place.
 *
 * The pipeline is pure and takes its side effects injected; this is the set it
 * takes in production. Four properties are implemented here rather than
 * assumed by the caller:
 *
 *   THE CLAIM IS CONDITIONAL. `ifRevisionId` makes the transition to
 *   `fetching_source` succeed for exactly one worker. The loser gets a 409,
 *   which is turned into `false` rather than an exception, because losing a
 *   race is a normal outcome and not an error.
 *
 *   GENERATION ALWAYS WRITES A DRAFT. `writeArticleDraft` refuses anything
 *   else. Publication is a separate conditional transaction that is available
 *   only after the server-side policy and editorial gates pass.
 *
 *   THE COVER IS COPIED ONCE. Sanity deduplicates assets by content hash, so a
 *   repeat upload returns the existing asset — but the job records the id
 *   anyway, so a repeat does not even reach the download.
 *
 *   READS DO NOT USE THE CDN. A worker that plans against a cached copy writes
 *   patches that were already applied.
 */

import {createClient} from '@sanity/client'

import {OPTIONAL_ARTICLE_FIELDS} from '../ingestion/article-mapper.mjs'
import {IngestionError, STAGE} from '../ingestion/errors.mjs'
import {isDraftId} from '../ingestion/ids.mjs'
import {downloadMedia} from './media-fetch.mjs'

export const API_VERSION = '2026-08-01'

/** Documents this project writes, so a misconfigured token fails clearly. */
export function readSanityConfig(env = process.env) {
  const projectId = env.SANITY_PROJECT_ID
  const dataset = env.SANITY_DATASET || 'production'
  const token = env.SANITY_WRITE_TOKEN

  const missing = []
  if (!projectId) missing.push('SANITY_PROJECT_ID')
  if (!token) missing.push('SANITY_WRITE_TOKEN')

  if (missing.length > 0) return {configured: false, missing}
  return {configured: true, projectId, dataset, token, apiVersion: env.SANITY_API_VERSION || API_VERSION}
}

export function createSanityWriteClient(config) {
  return createClient({
    projectId: config.projectId,
    dataset: config.dataset,
    apiVersion: config.apiVersion ?? API_VERSION,
    token: config.token,
    // Never the CDN for a process that writes: a cached read plans against
    // stale data and produces patches that have already been applied.
    useCdn: false,
    perspective: 'raw',
  })
}

/** True when a Sanity error is the optimistic-lock failure rather than a fault. */
function isRevisionConflict(error) {
  return error?.statusCode === 409 || /revision|mutation.*conflict/i.test(String(error?.message ?? ''))
}

/**
 * The effects the pipeline needs, backed by a real client.
 *
 * @param {object} deps
 * @param {import('@sanity/client').SanityClient} deps.client
 * @param {object} [deps.instagram]     createInstagramClient(...)
 * @param {object} [deps.transcriber]   createTranscriber(...)
 * @param {object} [deps.articleWriter] createArticleWriter(...)
 * @param {object} [deps.imageDescriber] createImageDescriber(...)
 * @param {typeof fetch} [deps.fetchImpl]
 * @param {object} [deps.logger]
 */
export function createIngestionEffects({
  client,
  instagram,
  transcriber,
  articleWriter,
  imageDescriber,
  fetchImpl = globalThis.fetch,
  logger = {info() {}, warn() {}, error() {}},
}) {
  const revisions = new Map()
  const effects = {
    async claimJob({id, ifRevisionId, set, unset}) {
      if (!ifRevisionId) return false
      try {
        const patch = client.patch(id).ifRevisionId(ifRevisionId).set(set)
        const result = await (unset?.length ? patch.unset(unset) : patch).commit({
          // A job document is liveEdit, so there is no draft to reconcile and
          // no autoGenerateArrayKeys work to do on these fields.
          visibility: 'sync',
        })
        revisions.set(id, result._rev)
        return true
      } catch (error) {
        if (isRevisionConflict(error)) return false
        throw error
      }
    },

    async patchJob({id, set, unset}) {
      const rev = revisions.get(id)
      if (!rev) throw new Error('Worker does not own this job')
      const patch = client.patch(id).ifRevisionId(rev).set(set ?? {})
      const result = await (unset?.length ? patch.unset(unset) : patch).commit({visibility: 'sync'})
      revisions.set(id, result._rev)
    },

    async loadDocument(id) {
      return (await client.getDocument(id)) ?? null
    },

    /**
     * Slugs already spoken for, so a new article never claims an existing URL.
     * Both published and draft articles count: a draft's slug is a URL someone
     * intends to use.
     */
    async loadTakenSlugs({exceptId} = {}) {
      const ids = exceptId ? [exceptId, `drafts.${exceptId}`] : []
      return client.fetch(
        '*[_type == "article" && defined(slug.current) && !(_id in $ids)].slug.current',
        {ids},
      )
    },

    /**
     * The one write that produces an article, in the two shapes it can take.
     *
     * NO DRAFT YET -> `create`. It fails if one appeared in the meantime,
     * which is the correct answer: something else made an article for this job
     * while we were working, and replacing it would be replacing that.
     *
     * A DRAFT ALREADY EXISTS -> a patch conditioned on the revision the run
     * read before it started generating. That window is minutes long — it
     * spans a transcription and a generation — and it is exactly long enough
     * for somebody to open the draft and start correcting it.
     * `createOrReplace` would take those corrections away without ever
     * knowing they happened. The guard turns that into a refusal the job can
     * report, and the editor keeps their words.
     *
     * The patch sets the whole document and unsets the optional fields the new
     * generation left out, so the result is the same as a replace — minus the
     * ability to lose somebody's work.
     */
    async writeArticleDraft({document, jobId, ifRevisionId = null}) {
      if (!isDraftId(document._id)) {
        // The last gate. Nothing above this line should ever produce a
        // published id; if something does, the write must not happen.
        throw new Error(`refusing to write a non-draft article id: ${document._id}`)
      }

      const {_id, ...fields} = document
      const unset = OPTIONAL_ARTICLE_FIELDS.filter((field) => !(field in fields))

      try {
        if (await client.getDocument(_id.slice(7))) throw new IngestionError("article_already_published", {stage: STAGE.WRITE})
        const jobRev = revisions.get(jobId)
        if (!jobRev) throw new Error("Worker does not own this job")
        const transaction = client.transaction().patch(jobId, p => p.ifRevisionId(jobRev).set({status: "generating"}))
        if (ifRevisionId) transaction.patch(_id, p => {
          const patch = p.ifRevisionId(ifRevisionId).set(fields)
          return unset.length ? patch.unset(unset) : patch
        })
        else transaction.create(document)
        const written = await transaction.commit({visibility: "sync", returnDocuments: true})
        const job = written.find(doc => doc._id === jobId)
        const draft = written.find(doc => doc._id === _id)
        revisions.set(jobId, job?._rev)
        return {rev: draft?._rev ?? null}
      } catch (error) {
        if (isRevisionConflict(error)) {
          // Not a fault and not worth retrying: the draft is not the one this
          // run planned against, and the only safe move is to leave it alone.
          throw new IngestionError('article_owned_by_editor', {
            stage: STAGE.WRITE,
            detail: `draft ${_id} changed under the run`,
            cause: error,
          })
        }
        throw error
      }
    },

    /**
     * Publish the just-written draft and close the job in one transaction.
     * The no-op fence on the draft makes deletion conditional on the exact
     * revision returned by writeArticleDraft, protecting a human edit made in
     * the final publication window.
     */
    async publishArticle({document, draftRevision, jobId, publishedId, publishedAt, generation}) {
      if (!isDraftId(document?._id) || !draftRevision || !publishedId) {
        throw new Error('automatic publication requires a fenced draft and published id')
      }
      if (await client.getDocument(publishedId)) {
        throw new IngestionError('article_already_published', {stage: STAGE.WRITE})
      }
      const jobRev = revisions.get(jobId)
      if (!jobRev) throw new Error('Worker does not own this job')

      const {_id, _rev, _createdAt, _updatedAt, ...fields} = document
      const published = {...fields, _id: publishedId, _type: 'article'}
      try {
        const transaction = client
          .transaction()
          .patch(_id, (patch) => patch.ifRevisionId(draftRevision).set({_autoPublishFence: publishedAt}))
          .create(published)
          .delete(_id)
          .patch(jobId, (patch) =>
            patch
              .ifRevisionId(jobRev)
              .set({
                status: 'published',
                completedAt: publishedAt,
                publishedAt,
                generation,
                articleRef: {_type: 'reference', _ref: publishedId, _weak: true},
              })
              .unset(['lockedAt', 'attentionMessage']),
          )
        await transaction.commit({visibility: 'sync'})
      } catch (error) {
        if (isRevisionConflict(error)) {
          throw new IngestionError('article_owned_by_editor', {
            stage: STAGE.WRITE,
            detail: `draft ${_id} changed before automatic publication`,
            cause: error,
          })
        }
        throw error
      }
    },

    /** A Sanity asset the editor uploaded -> bytes, for transcription. */
    async readAsset({assetRef}) {
      const asset = await client.getDocument(assetRef)
      if (!asset?.url) {
        throw new IngestionError('media_unsupported', {
          stage: STAGE.SOURCE,
          detail: `asset ${assetRef} has no url`,
        })
      }
      return downloadMedia({url: asset.url, expect: 'audio', fetchImpl})
    },

    /** The same, for a picture the optional description step is going to look at. */
    async readImageAsset({assetRef}) {
      const asset = await client.getDocument(assetRef)
      if (!asset?.url) {
        throw new IngestionError('media_unsupported', {
          stage: STAGE.COVER,
          detail: `asset ${assetRef} has no url`,
        })
      }
      return downloadMedia({url: asset.url, expect: 'image', fetchImpl})
    },
  }

  if (instagram?.configured) {
    effects.fetchInstagramMedia = ({permalink}) => instagram.fetchMediaByPermalink({permalink})

    effects.downloadMedia = ({url}) => downloadMedia({url, expect: 'audio', fetchImpl})

    effects.downloadImage = ({url}) => downloadMedia({url, expect: 'image', fetchImpl})

    /**
     * Copy a platform image into Sanity.
     *
     * Platform CDN links are signed and expire within days, so a cover has to
     * be stored rather than referenced — the same reason socialPost copies its
     * cover. Sanity deduplicates by content hash, so the same thumbnail
     * uploaded twice is one asset.
     */
    effects.uploadImageFromUrl = async ({url, label}) => {
      const {bytes, contentType, filename} = await downloadMedia({
        url,
        expect: 'image',
        fetchImpl,
      })
      const asset = await client.assets.upload('image', Buffer.from(bytes), {
        filename,
        contentType,
        label,
      })
      logger.info(`cover copied into Sanity as ${asset._id}`)
      return asset._id
    }
  }

  if (transcriber?.configured) {
    effects.transcribeMedia = (args) => transcriber.transcribeMedia(args)
  }

  if (articleWriter?.configured) {
    effects.generateArticle = (args) => articleWriter.generateArticle(args)
  }

  if (imageDescriber?.configured) {
    effects.analyzeImage = (args) => imageDescriber.describeImage(args)
  }

  return effects
}

/** Jobs waiting to run, oldest first so a queue drains in order. */
export const QUEUED_JOBS_QUERY = `*[_type == "articleIngestion" && status == "queued"] | order(_createdAt asc)[0...$limit]`

/**
 * A job whose worker died mid-run.
 *
 * Nothing recovers these automatically: a job that has been `generating` for
 * an hour is either a very slow model or a crashed process, and guessing wrong
 * means running an expensive job twice. `sweepStaleLocks` is offered as a
 * command a person runs, not a timer.
 */
export const STALE_JOBS_QUERY = `*[_type == "articleIngestion" && status in $inFlight && lockedAt < $before]`
