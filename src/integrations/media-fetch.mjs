/**
 * Downloading a file — only from somewhere the official API told us about.
 *
 * The rule this module exists to enforce: a URL that came from a person is
 * never fetched. Only two kinds of URL reach here, and both were produced by
 * an API we authenticated to —
 *
 *   Instagram CDN   the `media_url` / `thumbnail_url` of the connected
 *                   account's own post, signed and short-lived
 *   Sanity CDN      an asset the editor uploaded through the Studio
 *
 * so the allow-list below is not a filter over user input; it is a statement
 * of the only two places files can come from at all.
 *
 * Size and type are checked before anything is sent onward. A 400MB screen
 * recording should fail here, in one clear sentence to the editor, rather than
 * at a transcription API after an upload.
 */

import {IngestionError, STAGE} from '../ingestion/errors.mjs'
import {MEDIA_HOSTS} from './instagram-auth.mjs'
import {DEFAULT_MAX_BYTES, HttpGuardError, guardedFetch, readBodyWithLimit} from './http.mjs'

/** Where Sanity serves uploaded assets from. */
export const SANITY_HOSTS = Object.freeze(['cdn.sanity.io', 'sanity.io'])

/** Everything a download may come from. */
export const MEDIA_ALLOWED_HOSTS = Object.freeze([...MEDIA_HOSTS, ...SANITY_HOSTS])

/**
 * The cap for anything going to transcription.
 *
 * 25MB is the documented limit of OpenAI's transcription endpoint. Checking it
 * here means the editor is told to attach an audio-only file while they are
 * still looking at the job, rather than after a long upload fails.
 * Configurable, because a documented limit is a fact about today.
 */
export const MAX_TRANSCRIBE_BYTES = Number(process.env.OPENAI_MAX_AUDIO_BYTES) || 25 * 1024 * 1024

/** MIME prefixes that can carry speech. */
const AUDIBLE_PREFIXES = Object.freeze(['audio/', 'video/'])

/** MIME prefixes that can be a cover. */
const IMAGE_PREFIX = 'image/'

function extensionFor(contentType) {
  const known = {
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/wav': 'wav',
    'audio/webm': 'webm',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  }
  return known[String(contentType).split(';')[0].trim().toLowerCase()] ?? 'bin'
}

/** `audio/mpeg; charset=x` -> `audio/mpeg` */
export function baseMimeType(contentType) {
  return String(contentType || '').split(';')[0].trim().toLowerCase()
}

export function isAudible(contentType) {
  const mime = baseMimeType(contentType)
  return AUDIBLE_PREFIXES.some((prefix) => mime.startsWith(prefix))
}

export function isImage(contentType) {
  return baseMimeType(contentType).startsWith(IMAGE_PREFIX)
}

/**
 * Fetch a file, with every guard applied.
 *
 * @param {object} args
 * @param {string} args.url        must have come from an API response
 * @param {number} [args.maxBytes]
 * @param {'audio'|'image'|'any'} [args.expect]
 * @param {typeof fetch} [args.fetchImpl]
 * @returns {Promise<{bytes: Uint8Array, contentType: string, filename: string}>}
 */
export async function downloadMedia({
  url,
  maxBytes = DEFAULT_MAX_BYTES,
  expect = 'any',
  fetchImpl = globalThis.fetch,
  allowedHosts = MEDIA_ALLOWED_HOSTS,
}) {
  let response
  try {
    response = await guardedFetch(url, {allowedHosts, fetchImpl})
  } catch (error) {
    if (error instanceof HttpGuardError && error.code === "too_large") throw new IngestionError("media_too_large", {stage: STAGE.SOURCE})
    if (error instanceof HttpGuardError && error.code === "timeout") throw new IngestionError("media_download_failed", {stage: STAGE.SOURCE})
    if (error instanceof HttpGuardError) {
      // A refused host is a bug or an attack, never a transient condition, so
      // it must not be retried.
      throw new IngestionError('media_unsupported', {
        stage: STAGE.SOURCE,
        detail: `download refused: ${error.code}`,
        cause: error,
      })
    }
    throw new IngestionError('media_download_failed', {stage: STAGE.SOURCE, cause: error})
  }

  if (!response.ok) {
    throw new IngestionError('media_download_failed', {
      stage: STAGE.SOURCE,
      detail: `download responded ${response.status}`,
    })
  }

  const contentType = baseMimeType(response.headers.get('content-type')) || 'application/octet-stream'

  if (expect === 'audio' && !isAudible(contentType)) {
    throw new IngestionError('media_unsupported', {
      stage: STAGE.SOURCE,
      detail: `expected audio or video, received ${contentType}`,
    })
  }
  if (expect === 'image' && !isImage(contentType)) {
    throw new IngestionError('media_unsupported', {
      stage: STAGE.COVER,
      detail: `expected an image, received ${contentType}`,
    })
  }

  let bytes
  try {
    bytes = await readBodyWithLimit(response, maxBytes)
  } catch (error) {
    if (error instanceof HttpGuardError && error.code === 'too_large') {
      throw new IngestionError('media_too_large', {stage: STAGE.SOURCE, cause: error})
    }
    throw new IngestionError('media_download_failed', {stage: STAGE.SOURCE, cause: error})
  }

  return {
    bytes,
    contentType,
    // A name is required by the transcription endpoint's multipart body and is
    // how it infers the container format. Derived from the type rather than
    // from the URL, which may carry a signature instead of a filename.
    filename: `source.${extensionFor(contentType)}`,
  }
}

/** The same, with the transcription cap and an audio expectation. */
export function downloadForTranscription(args) {
  return downloadMedia({...args, expect: 'audio', maxBytes: MAX_TRANSCRIBE_BYTES})
}
