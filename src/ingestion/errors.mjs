/**
 * What goes wrong, said twice: once for the editor, once for the log.
 *
 * A failed job is read by two audiences with opposite needs. Alexander needs a
 * sentence that tells him whether to do something and what. Whoever debugs it
 * needs the upstream detail. The two are separated here so that the detailed
 * one can never end up in the document — `lastError.message` is written into
 * Sanity and shown in the Studio, and Sanity's dataset is public.
 *
 * So: `message` is chosen from a fixed table by code, never composed from an
 * upstream string. There is no path by which an API response body, a token, a
 * transcript or a file name reaches the stored error.
 */

/** Where in the run it broke. Used for grouping, not shown to the editor. */
export const STAGE = Object.freeze({
  CLAIM: 'claim',
  SOURCE: 'source',
  TRANSCRIPTION: 'transcription',
  GENERATION: 'generation',
  MAPPING: 'mapping',
  WRITE: 'write',
  COVER: 'cover',
})

/**
 * Every failure the pipeline can record.
 *
 * `retryable` is a property of the code, not a judgement made at the call
 * site, so "Try again" is offered on exactly the failures that can succeed on
 * a second run. A rate limit can. A link that is not ours cannot, however many
 * times it is tried.
 */
const CATALOGUE = Object.freeze({
  // ---- source
  invalid_instagram_url: {
    retryable: false,
    message: 'That Instagram link could not be read. Open the post and use “Copy link”.',
  },
  instagram_not_configured: {
    retryable: false,
    message:
      'Instagram is not connected yet. Paste the transcript instead, or attach the audio or video.',
  },
  instagram_media_not_found: {
    retryable: false,
    message:
      'That post was not found on the connected account. If it belongs to another account, paste the transcript or attach the media instead.',
  },
  instagram_unauthorized: {
    retryable: false,
    message: 'The Instagram connection was refused. It probably needs to be reconnected.',
  },
  instagram_unavailable: {
    retryable: true,
    message: 'Instagram did not answer. Try again in a few minutes.',
  },
  source_missing: {
    retryable: false,
    message: 'More context is needed. Add a complete caption, a transcript, or audio or video. A picture alone is not enough.',
  },
  media_too_large: {
    retryable: false,
    message:
      'That file is too large to transcribe. Paste the transcript instead, or attach a smaller audio-only file.',
  },
  media_unsupported: {
    retryable: false,
    message:
      'That file type cannot be transcribed. Attach an audio or video file, or paste the transcript.',
  },
  media_download_failed: {
    retryable: true,
    message: 'The media could not be downloaded. Try again in a few minutes.',
  },

  // ---- transcription
  transcription_failed: {
    retryable: true,
    message: 'The transcription service did not answer. Try again in a few minutes.',
  },
  transcription_empty: {
    retryable: false,
    message:
      'No speech was found in that file. Paste the transcript, or attach a file with clear audio.',
  },
  transcription_not_configured: {
    retryable: false,
    message: 'Transcription is not configured yet. Paste the transcript instead.',
  },

  // ---- generation
  generation_failed: {
    retryable: true,
    message: 'The writing step did not finish. Try again in a few minutes.',
  },
  generation_invalid_output: {
    retryable: false,
    message:
      'The draft that came back was not usable. This is worth reporting — the source was kept, nothing was written.',
  },
  generation_not_configured: {
    retryable: true,
    message: 'The writing step is not configured yet. Ask the administrator to configure it, then try again. Nothing was written.',
  },
  generation_refused: {
    retryable: false,
    message: 'The writing step declined to work from this source. Nothing was written.',
  },

  // ---- write
  article_already_published: {
    retryable: false,
    message:
      'The article from this job is already published, so it was left alone. Edit it directly in the article editor.',
  },
  article_owned_by_editor: {
    retryable: false,
    message:
      'The draft from this job has been edited by hand, so it was left alone. Continue editing it directly in the article editor.',
  },
  write_failed: {
    retryable: true,
    message: 'Saving the draft did not finish. Try again — nothing was half-written.',
  },

  // ---- claim / infrastructure
  already_running: {
    retryable: false,
    message: 'This job is already running.',
  },
  lost_race: {
    retryable: false,
    message: 'Another run picked this job up first.',
  },
  unexpected: {
    retryable: true,
    message: 'Something unexpected went wrong. Try again; if it repeats, it needs a look.',
  },
})

export const ERROR_CODES = Object.freeze(Object.keys(CATALOGUE))

/**
 * Failures that are a request rather than a fault.
 *
 * These end the job in `input_required` instead of `failed`, because there is
 * a specific thing a person can do — paste the transcript, attach a smaller
 * file — and "Stopped" would suggest something broke.
 */
export const NEEDS_INPUT_CODES = Object.freeze([
  'source_missing',
  'media_too_large',
  'media_unsupported',
  'transcription_empty',
  'transcription_not_configured',
  'instagram_media_not_found',
  'instagram_not_configured',
  'instagram_unauthorized',
])

export class IngestionError extends Error {
  /**
   * @param {string} code   a key of CATALOGUE
   * @param {object} [opts]
   * @param {string} [opts.stage]
   * @param {string} [opts.detail] technical detail for the server log only —
   *                               never stored, never shown to the editor
   * @param {Error}  [opts.cause]
   */
  constructor(code, {stage = STAGE.SOURCE, detail, cause} = {}) {
    const entry = CATALOGUE[code] || CATALOGUE.unexpected
    super(entry.message)
    this.name = 'IngestionError'
    this.code = CATALOGUE[code] ? code : 'unexpected'
    this.stage = stage
    this.retryable = entry.retryable
    this.detail = detail
    if (cause) this.cause = cause
  }
}

/** True when this failure could plausibly succeed if run again. */
export function isRetryableCode(code) {
  return Boolean(CATALOGUE[code]?.retryable)
}

/** The editor-facing sentence for a code. */
export function messageForCode(code) {
  return (CATALOGUE[code] || CATALOGUE.unexpected).message
}

/**
 * Any thrown value -> the `lastError` object stored on the job.
 *
 * An error that is not one of ours becomes `unexpected`: its message is
 * discarded rather than passed through, because an arbitrary exception message
 * is exactly where a URL with a token in its query string would show up.
 */
export function toStoredError(error, {stage = STAGE.SOURCE, now = () => new Date()} = {}) {
  const isOurs = error instanceof IngestionError
  const code = isOurs ? error.code : 'unexpected'
  return {
    stage: isOurs ? error.stage : stage,
    code,
    message: messageForCode(code),
    retryable: isRetryableCode(code),
    occurredAt: now().toISOString(),
  }
}
