/**
 * The lifecycle of one ingestion job.
 *
 * An `articleIngestion` document is a job record: it exists so that a run can
 * be started, watched, understood after it failed, and retried — and so that
 * two runs of the same job cannot both write an article.
 *
 * `published` is recorded only after the same transaction creates the
 * published article. It is an operational receipt for the client history,
 * never an independent editorial switch.
 */

/** Every status a job may hold. */
export const STATUS = Object.freeze({
  /** Waiting for a human: something the pipeline needs is missing. */
  INPUT_REQUIRED: 'needs_input',
  LEGACY_INPUT_REQUIRED: 'input_required',
  /** Ready to run. The only status the worker picks up. */
  QUEUED: 'queued',
  /** Reading the source — Instagram media, or attached files. */
  FETCHING_SOURCE: 'fetching_source',
  /** Turning audio or video into text. */
  TRANSCRIBING: 'transcribing',
  /** Looking at the picture, to suggest a description a human then checks. */
  ANALYZING_MEDIA: 'analyzing_media',
  /** Asking the model for the intermediate article format. */
  GENERATING: 'generating',
  /** The article draft exists, but no cover could be obtained for it. */
  NEEDS_COVER: 'needs_cover',
  /** Done. A draft is waiting for a human. */
  READY_FOR_REVIEW: 'ready_for_review',
  /** A draft exists, but an editorial gate prevents automatic publication. */
  NEEDS_ATTENTION: 'needs_attention',
  /** The article and this receipt were committed in the same transaction. */
  PUBLISHED: 'published',
  /** Stopped on an error. Retryable or not — see `lastError.retryable`. */
  FAILED: 'failed',
})

export const STATUSES = Object.freeze(Object.values(STATUS))

/**
 * Which statuses may follow which.
 *
 * Read this as the whole contract: anything not listed is refused by
 * `assertTransition`, including the self-transitions that would otherwise let
 * a second worker "re-claim" a job that is already running.
 */
export const ALLOWED_TRANSITIONS = Object.freeze({
  // A job created without enough input, or sent back by the pipeline for more.
  [STATUS.LEGACY_INPUT_REQUIRED]: Object.freeze([STATUS.QUEUED]),
  [STATUS.INPUT_REQUIRED]: Object.freeze([STATUS.QUEUED]),

  // Claiming. Only the worker performs this one, and only once — the write is
  // conditioned on the document revision, so the loser of a race writes nothing.
  [STATUS.QUEUED]: Object.freeze([STATUS.FETCHING_SOURCE, STATUS.FAILED]),

  [STATUS.FETCHING_SOURCE]: Object.freeze([
    STATUS.TRANSCRIBING,
    STATUS.ANALYZING_MEDIA,
    STATUS.GENERATING,
    STATUS.INPUT_REQUIRED,
    STATUS.FAILED,
    // The idempotent finish. A retry of a job that already produced a draft
    // discovers that at the source step — deliberately, before anything
    // expensive — and ends there without transcribing or generating again.
    STATUS.READY_FOR_REVIEW,
    STATUS.NEEDS_COVER,
  ]),

  [STATUS.TRANSCRIBING]: Object.freeze([
    STATUS.ANALYZING_MEDIA,
    STATUS.GENERATING,
    STATUS.INPUT_REQUIRED,
    STATUS.FAILED,
  ]),

  // Looking at the picture. It moves forward or it breaks — and it does not
  // break on its own account: a model that cannot describe an image is not a
  // reason to lose an article, so the step swallows its own failure and
  // records a warning instead. FAILED stays reachable for everything else.
  [STATUS.ANALYZING_MEDIA]: Object.freeze([STATUS.GENERATING, STATUS.FAILED]),

  // Generation either leaves a safe draft for review/repair or, when the
  // server-only policy is enabled and every gate passes, publishes it.
  [STATUS.GENERATING]: Object.freeze([
    STATUS.READY_FOR_REVIEW,
    STATUS.NEEDS_COVER,
    STATUS.NEEDS_ATTENTION,
    STATUS.PUBLISHED,
    STATUS.FAILED,
  ]),

  // A missing cover is an editorial gap, not a failure: the draft exists and
  // is reviewable. Re-queueing is how a newly attached cover gets picked up.
  [STATUS.NEEDS_COVER]: Object.freeze([STATUS.READY_FOR_REVIEW, STATUS.QUEUED]),

  // Terminal for the pipeline. Regeneration is a separate, explicit action
  // (see `regenerate` in the Studio tool), never something a retry does.
  [STATUS.READY_FOR_REVIEW]: Object.freeze([]),
  [STATUS.NEEDS_ATTENTION]: Object.freeze([STATUS.QUEUED]),
  [STATUS.PUBLISHED]: Object.freeze([]),

  // Retry. Guarded by `lastError.retryable` in `assertRetryable`, not here:
  // this table says what is structurally possible, that check says what is wise.
  [STATUS.FAILED]: Object.freeze([STATUS.QUEUED]),
})

/** The status a job is created in when it has everything it needs. */
export const INITIAL_STATUS = STATUS.QUEUED

/** The only status a worker may claim. */
export const CLAIMABLE_STATUS = STATUS.QUEUED

/** Statuses in which a run is in flight and a second worker must stand down. */
export const IN_FLIGHT_STATUSES = Object.freeze([
  STATUS.FETCHING_SOURCE,
  STATUS.TRANSCRIBING,
  STATUS.ANALYZING_MEDIA,
  STATUS.GENERATING,
])

/** Statuses from which the editor may send a job back to the queue. */
export const REQUEUEABLE_STATUSES = Object.freeze([
  STATUS.FAILED,
  STATUS.LEGACY_INPUT_REQUIRED,
  STATUS.INPUT_REQUIRED,
  STATUS.NEEDS_COVER,
  STATUS.NEEDS_ATTENTION,
])

export class InvalidTransitionError extends Error {
  constructor(from, to) {
    super(`invalid ingestion transition: ${String(from)} -> ${String(to)}`)
    this.name = 'InvalidTransitionError'
    this.from = from
    this.to = to
  }
}

export function isStatus(value) {
  return STATUSES.includes(value)
}

/** True when `to` may follow `from`. */
export function canTransition(from, to) {
  if (!isStatus(from) || !isStatus(to)) return false
  return ALLOWED_TRANSITIONS[from].includes(to)
}

/** Throws unless `to` may follow `from`. Returns `to` so it can wrap a value. */
export function assertTransition(from, to) {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to)
  return to
}

/** True when the job is mid-run and must not be touched by another worker. */
export function isInFlight(status) {
  return IN_FLIGHT_STATUSES.includes(status)
}

/** True when a job has finished and produced something a human can review. */
export function isReviewable(status) {
  return [STATUS.READY_FOR_REVIEW, STATUS.NEEDS_COVER, STATUS.NEEDS_ATTENTION].includes(status)
}

/**
 * May the editor press "Try again"?
 *
 * A failure is only retryable when the pipeline said so. A malformed payload,
 * a link that is not ours, a model that returned something invalid twice —
 * those come back the same way however many times they are run, and offering
 * a button that quietly does nothing is worse than not offering it.
 */
export function canRequeue(job) {
  const status = job?.status
  if (!REQUEUEABLE_STATUSES.includes(status)) return false
  if (status === STATUS.FAILED) return job?.lastError?.retryable === true
  return true
}

/** May a new submission complement this job without replacing machine work? */
export function canSupplement(job) {
  if ([STATUS.INPUT_REQUIRED, STATUS.LEGACY_INPUT_REQUIRED, STATUS.NEEDS_COVER, STATUS.NEEDS_ATTENTION].includes(job?.status)) return true
  return job?.status === STATUS.FAILED && job?.lastError?.retryable === true
}
