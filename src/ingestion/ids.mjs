/**
 * Deterministic ids for ingestion jobs and the articles they produce.
 *
 * Same principle as src/social/ids.mjs: the id is derived from the thing
 * itself, so "run this twice" is answered by the data rather than by a query
 * and a hope. Three separate duplications are prevented here, and each one is
 * a different accident:
 *
 *   double-click        -> one idempotency key per submission, so the second
 *                          create lands on the same document id
 *   same link, twice    -> the key for an Instagram job is the shortcode, so
 *                          pasting a link a week later reopens the same job
 *   retry               -> the article id is derived from the job, so a second
 *                          run patches the draft it made rather than making
 *                          another one
 */

import {draftIdFor, isDraftId} from '../social/ids.mjs'

/** Job documents. */
const INGESTION_PREFIX = 'ingestion'

/** Articles produced by the automation, by path. */
const ARTICLE_SOCIAL_PREFIX = 'article.social'
const ARTICLE_INGESTION_PREFIX = 'article.ingestion'

/**
 * Sanity document ids allow letters, digits, dot, dash and underscore. A key
 * is validated against that set rather than escaped, for the same reason as
 * an external id: a key we cannot write verbatim is a key we cannot look up.
 */
const KEY_PATTERN = /^[A-Za-z0-9_-]{6,80}$/

export class InvalidIdempotencyKeyError extends Error {
  constructor(message) {
    super(message)
    this.name = 'InvalidIdempotencyKeyError'
  }
}

export function assertValidIdempotencyKey(key) {
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
    throw new InvalidIdempotencyKeyError(
      `idempotency key must be 6-80 characters of A-Z, a-z, 0-9, "-" or "_" (received ${JSON.stringify(key)})`,
    )
  }
  return key
}

/**
 * The key for a job started from an Instagram link.
 *
 * Derived from the shortcode, so the same post always maps to the same job.
 * Pasting the link again reopens the existing job — including its history and
 * the article it already made — instead of starting a parallel run against the
 * same source.
 */
export function instagramIdempotencyKey(shortcode) {
  return assertValidIdempotencyKey(`ig-${shortcode}`)
}

/**
 * The key for a job started from a transcript.
 *
 * There is nothing stable to derive it from — two transcripts about the same
 * evening are two articles — so the caller supplies randomness. It is
 * generated once when the form is opened, which is what makes a double-click
 * land on one document: both clicks carry the same key.
 */
export function transcriptIdempotencyKey(random) {
  if (typeof random !== 'string' || random.trim() === '') {
    throw new InvalidIdempotencyKeyError('transcript jobs need a generated key')
  }
  const cleaned = random.trim().replace(/[^A-Za-z0-9_-]/g, '')
  return assertValidIdempotencyKey(`tr-${cleaned}`.slice(0, 80))
}

/** `ingestion.<key>` — the job document id. */
export function buildIngestionId(idempotencyKey) {
  assertValidIdempotencyKey(idempotencyKey)
  return `${INGESTION_PREFIX}.${idempotencyKey}`
}

/** The job's key, recovered from its document id. Null when the id is not ours. */
export function idempotencyKeyFromIngestionId(id) {
  if (typeof id !== 'string') return null
  const bare = isDraftId(id) ? id.slice('drafts.'.length) : id
  if (!bare.startsWith(`${INGESTION_PREFIX}.`)) return null
  const key = bare.slice(INGESTION_PREFIX.length + 1)
  return KEY_PATTERN.test(key) ? key : null
}

/**
 * The id of the article a job produces.
 *
 * Always a draft id. The automation has no way to address a published article,
 * which is how "never publish programmatically" stops being a rule and starts
 * being a property of the code: there is no function here that returns one.
 *
 * Two shapes, because the two paths have different natural identities:
 *
 *   drafts.article.social.instagram.<externalId>   one article per post
 *   drafts.article.ingestion.<key>                 one article per submission
 */
export function buildArticleDraftId(job) {
  return draftIdFor(buildArticlePublishedId(job))
}

/**
 * The published id the draft would become, for comparison only.
 *
 * Nothing in this project writes to it. It exists so the pipeline can ask "has
 * a human already published the article this job made?" and stop.
 */
export function buildArticlePublishedId(job) {
  const key = job?.idempotencyKey
  assertValidIdempotencyKey(key)

  if (job?.sourceType === 'instagram') {
    const externalId = job?.instagramExternalId
    if (typeof externalId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(externalId)) {
      throw new InvalidIdempotencyKeyError(
        'an Instagram job needs instagramExternalId before its article id can be derived',
      )
    }
    return `${ARTICLE_SOCIAL_PREFIX}.instagram.${externalId}`
  }

  return `${ARTICLE_INGESTION_PREFIX}.${key}`
}

export {draftIdFor, isDraftId}
