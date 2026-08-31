/**
 * Turning a platform payload into our own shape.
 *
 * Nothing downstream ever sees a raw API object: this is the only place that
 * knows field names like `media_url` or `timestamp`. Adding a second platform
 * later means adding a normalizer here, not changing the plan or the writer.
 *
 * The cover image URL is returned separately from the document fields on
 * purpose. Platform CDN links are signed and expire within days, so the URL is
 * a fetch instruction for the moment of creation, never a stored value.
 */

import {assertValidExternalId} from './ids.mjs'

const INSTAGRAM_PLATFORM = 'instagram'

/** Media types we model, using the platform's own vocabulary so mapping stays identity. */
const MEDIA_TYPES = Object.freeze(['IMAGE', 'VIDEO', 'CAROUSEL_ALBUM'])

/**
 * The fields the future platform client must request from the media edge.
 *
 * It lives next to the parser rather than in the client so the request and the
 * thing that reads the response cannot drift apart; a test asserts that this
 * list is sufficient to normalize a post.
 */
export const INSTAGRAM_MEDIA_FIELDS = Object.freeze([
  'id',
  'caption',
  'media_type',
  'media_url',
  'thumbnail_url',
  'permalink',
  'timestamp',
])

export class NormalizationError extends Error {
  constructor(message, {externalId} = {}) {
    super(message)
    this.name = 'NormalizationError'
    this.externalId = externalId
  }
}

function requireString(value, field, externalId) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new NormalizationError(`missing or empty "${field}"`, {externalId})
  }
  return value
}

function toIsoDate(value, externalId) {
  requireString(value, 'timestamp', externalId)
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new NormalizationError(`unparseable timestamp: ${JSON.stringify(value)}`, {externalId})
  }
  return parsed.toISOString()
}

/**
 * For a video the usable still is `thumbnail_url`; for a photo or a carousel
 * it is `media_url`. A video without a thumbnail is an error rather than a
 * silent card with no image.
 */
function pickCoverSourceUrl(raw, mediaType, externalId) {
  const candidate = mediaType === 'VIDEO' ? raw.thumbnail_url : raw.media_url
  return requireString(candidate, mediaType === 'VIDEO' ? 'thumbnail_url' : 'media_url', externalId)
}

/**
 * One raw Instagram media object -> `{fields, coverSourceUrl}`.
 *
 * `fields` holds machine fields only, and never `cover`: the cover is attached
 * after the image has been uploaded, and only when the document is created.
 *
 * Throws NormalizationError when the payload cannot be trusted. Callers that
 * process a batch should use `normalizeInstagramMediaList`.
 */
export function normalizeInstagramMedia(raw) {
  if (raw == null || typeof raw !== 'object') {
    throw new NormalizationError('payload is not an object')
  }

  const externalId = typeof raw.id === 'string' ? raw.id : String(raw.id ?? '')
  assertValidExternalId(externalId)

  const mediaType = requireString(raw.media_type, 'media_type', externalId)
  if (!MEDIA_TYPES.includes(mediaType)) {
    throw new NormalizationError(`unknown media_type: ${JSON.stringify(mediaType)}`, {externalId})
  }

  const permalink = requireString(raw.permalink, 'permalink', externalId)
  if (!/^https?:\/\//i.test(permalink)) {
    throw new NormalizationError(`permalink is not an http(s) URL: ${permalink}`, {externalId})
  }

  return {
    externalId,
    coverSourceUrl: pickCoverSourceUrl(raw, mediaType, externalId),
    fields: {
      platform: INSTAGRAM_PLATFORM,
      externalId,
      mediaType,
      // A post with no caption is normal; an empty string keeps the field's
      // type stable so a diff never reads as "changed" between null and "".
      caption: typeof raw.caption === 'string' ? raw.caption : '',
      permalink,
      publishedAt: toIsoDate(raw.timestamp, externalId),
    },
  }
}

/**
 * Normalize a batch, keeping the good items and collecting the bad ones.
 *
 * One malformed post should not stop the whole run, but it must not disappear
 * silently either — the caller decides what to do with `errors`.
 */
export function normalizeInstagramMediaList(list) {
  if (!Array.isArray(list)) {
    throw new NormalizationError('expected an array of media objects')
  }

  const items = []
  const errors = []
  const seen = new Set()

  for (const raw of list) {
    try {
      const item = normalizeInstagramMedia(raw)
      // A duplicate id inside one response would make the plan ambiguous.
      if (seen.has(item.externalId)) {
        errors.push({externalId: item.externalId, message: 'duplicate externalId in response'})
        continue
      }
      seen.add(item.externalId)
      items.push(item)
    } catch (error) {
      errors.push({
        externalId: error.externalId ?? null,
        message: error.message,
      })
    }
  }

  return {items, errors}
}
