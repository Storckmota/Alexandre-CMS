/**
 * Deterministic document ids for social posts.
 *
 * The id is derived from the platform id, which makes deduplication a property
 * of the data rather than a query: syncing the same post fifty times produces
 * one document, with no "does it exist?" round trip and no race between the
 * check and the write.
 *
 *   social.instagram.17912345678901234
 */

const ID_NAMESPACE = 'social'

/** Sanity keeps an unpublished edit at the same id behind this prefix. */
const DRAFTS_PREFIX = 'drafts.'

/** Platforms the model accepts today. The enum exists so adding one is a decision, not a typo. */
const SUPPORTED_PLATFORMS = Object.freeze(['instagram'])

/**
 * Sanity document ids allow letters, numbers, dot, dash and underscore.
 * External ids are validated against that set rather than escaped, because an
 * id we cannot represent verbatim is an id we would not be able to look up
 * again reliably.
 */
const EXTERNAL_ID_PATTERN = /^[A-Za-z0-9_-]+$/
const MAX_EXTERNAL_ID_LENGTH = 128

export class InvalidExternalIdError extends Error {
  constructor(message) {
    super(message)
    this.name = 'InvalidExternalIdError'
  }
}

export class UnsupportedPlatformError extends Error {
  constructor(message) {
    super(message)
    this.name = 'UnsupportedPlatformError'
  }
}

/** Throws unless `platform` is one we model. */
function assertSupportedPlatform(platform) {
  if (!SUPPORTED_PLATFORMS.includes(platform)) {
    throw new UnsupportedPlatformError(
      `unsupported platform: ${JSON.stringify(platform)} (expected one of ${SUPPORTED_PLATFORMS.join(', ')})`,
    )
  }
  return platform
}

/** Throws unless `externalId` can be used verbatim inside a document id. */
export function assertValidExternalId(externalId) {
  if (typeof externalId !== 'string' || externalId.length === 0) {
    throw new InvalidExternalIdError('externalId must be a non-empty string')
  }
  if (externalId.length > MAX_EXTERNAL_ID_LENGTH) {
    throw new InvalidExternalIdError(
      `externalId is longer than ${MAX_EXTERNAL_ID_LENGTH} characters`,
    )
  }
  if (!EXTERNAL_ID_PATTERN.test(externalId)) {
    throw new InvalidExternalIdError(
      `externalId contains characters that cannot appear in a document id: ${JSON.stringify(externalId)}`,
    )
  }
  return externalId
}

/**
 * `social.<platform>.<externalId>` — the document id for a mirrored post.
 * Never returns a draft id: synced documents are always published documents.
 */
export function buildSocialPostId(platform, externalId) {
  assertSupportedPlatform(platform)
  assertValidExternalId(externalId)
  return `${ID_NAMESPACE}.${platform}.${externalId}`
}

/**
 * The id of the unpublished edit of a published document.
 *
 * Social posts use the normal draft -> Publish flow, so an editor curating a
 * title creates a document at this id holding a copy of everything else,
 * machine fields included. The sync has to keep that copy current.
 */
export function draftIdFor(publishedId) {
  if (typeof publishedId !== 'string' || publishedId === '') {
    throw new TypeError('draftIdFor expects a published document id')
  }
  if (isDraftId(publishedId)) return publishedId
  return `${DRAFTS_PREFIX}${publishedId}`
}

/** True when `id` addresses an unpublished edit rather than the live document. */
export function isDraftId(id) {
  return typeof id === 'string' && id.startsWith(DRAFTS_PREFIX)
}
