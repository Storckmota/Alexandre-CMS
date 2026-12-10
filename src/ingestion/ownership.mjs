/**
 * Field ownership for articleIngestion documents.
 *
 * Same idea as src/social/field-ownership.mjs, and for the same reason: the
 * split between "what a person typed" and "what the run recorded" is enforced
 * by code that everything goes through, not by a rule someone has to remember.
 *
 * The direction of protection is the mirror image of socialPost, though.
 * There, the sync must never overwrite a human's curation. Here, a human must
 * never hand-edit the job's own record of what happened — an `articleRef`
 * typed by hand would point the idempotency check at the wrong article, and a
 * hand-set `status` would let a job be claimed twice.
 */

/** Written by the editor, in the Studio tool. */
export const INPUT_FIELDS = Object.freeze([
  'sourceType',
  'instagramUrl',
  // What he wrote under the post, typed or pasted by the editor. Deliberately
  // a field of its own rather than a second use of `suppliedTranscript`: a
  // caption and a transcript are different kinds of writing, the prompt labels
  // them differently to the model, and one overwriting the other would lose
  // the distinction at exactly the point it matters.
  'suppliedCaption',
  'suppliedTranscript',
  'sourceMedia',
  'preferredCover',
  'outputLanguage',
  'editorialNotes',
  'requestedCategory',
  // Off unless the editor asks for it. See `resolveMediaAnalysis`.
  'analyzeMedia',
  'submissionRevision',
])

/** Written by the pipeline. Shown read-only in the Studio. */
export const MACHINE_FIELDS = Object.freeze([
  'status',
  'idempotencyKey',
  'instagramExternalId',
  'normalizedPermalink',
  'sourceCaption',
  // Whether the lookup found the post. The manual fallback runs when it did
  // not, and a job that does not say so reads like one that never looked.
  'instagramLookup',
  'normalizedTranscript',
  'transcriptionKey',
  'sourcePublishedAt',
  'sourceMediaType',
  // What the model said it could see in the picture. A suggestion for the
  // editor and nothing else — it is never fed to the writing step and never
  // written into an article. See `resolveMediaAnalysis` in pipeline.mjs.
  'mediaAnalysis',
  // The last validated generation, kept so a retry after a failed write does
  // not pay for the same article twice.
  'generationCheckpoint',
  'articleRef',
  // The image the run copied into Sanity, recorded the moment it exists so a
  // later failure never causes the same picture to be fetched and stored twice.
  'coverAssetId',
  'attempts',
  'lockedAt',
  'startedAt',
  'completedAt',
  'lastError',
  'generation',
  'attentionMessage',
  'publishedAt',
])

/**
 * Set once, when the job is created, and never again.
 *
 * `idempotencyKey` is the basis of the job's document id and of the article id
 * for the transcript path; changing it after the fact would detach a job from
 * the article it produced. `sourceType` decides which path runs, and switching
 * it mid-flight would mean a job whose record describes a run that never
 * happened — re-submit instead, which is cheap.
 */
export const IMMUTABLE_FIELDS = Object.freeze(['idempotencyKey', 'submissionRevision'])

/**
 * Machine fields written at most once per job.
 *
 * `articleRef` is the whole idempotency guarantee: a retry must land on the
 * article the first attempt created, and a second run must never be able to
 * point the job at a second article. `startedAt` is the first claim, not the
 * latest one — `lockedAt` carries that.
 */
export const WRITE_ONCE_MACHINE_FIELDS = Object.freeze([
  'articleRef',
  'coverAssetId',
  'startedAt',
])

const overlap = INPUT_FIELDS.filter((field) => MACHINE_FIELDS.includes(field))
if (overlap.length > 0) {
  throw new Error(
    `ingestion/ownership: fields claimed by both editor and machine: ${overlap.join(', ')}`,
  )
}

export function isMachineField(field) {
  return MACHINE_FIELDS.includes(field)
}

export function isInputField(field) {
  return INPUT_FIELDS.includes(field)
}

/** Keep only the fields the editor is allowed to send. Anything else is dropped. */
export function pickInputFields(source) {
  const out = {}
  for (const field of INPUT_FIELDS) {
    if (source != null && Object.prototype.hasOwnProperty.call(source, field)) {
      out[field] = source[field]
    }
  }
  return out
}

/** Keep only machine fields. Used when the pipeline assembles a progress patch. */
export function pickMachineFields(source) {
  const out = {}
  for (const field of MACHINE_FIELDS) {
    if (source != null && Object.prototype.hasOwnProperty.call(source, field)) {
      out[field] = source[field]
    }
  }
  return out
}

/**
 * Belt and braces, in both directions.
 *
 * `assertNoInputFields` guards a pipeline patch: the run records what it did,
 * it does not rewrite what the editor asked for. If a run could edit
 * `suppliedTranscript`, the audit trail would stop being evidence.
 */
export function assertNoInputFields(payload, context = 'patch') {
  const offenders = Object.keys(payload || {}).filter((field) => isInputField(field))
  if (offenders.length > 0) {
    throw new Error(
      `${context}: refusing to overwrite editor-owned field(s): ${offenders.join(', ')}`,
    )
  }
  return payload
}

/** Guards a submission: the editor cannot set `status`, `articleRef` or `attempts`. */
export function assertNoMachineFields(payload, context = 'submission') {
  const offenders = Object.keys(payload || {}).filter((field) => isMachineField(field))
  if (offenders.length > 0) {
    throw new Error(
      `${context}: refusing to accept machine-owned field(s) from an editor: ${offenders.join(', ')}`,
    )
  }
  return payload
}
