/**
 * Reading an Instagram link the editor pasted — safely.
 *
 * A pasted URL is untrusted input that later decides what we fetch, so it is
 * parsed and rebuilt rather than cleaned up in place. Nothing downstream ever
 * sees the original string: it sees a shortcode, and the canonical permalink
 * we rebuilt from it.
 *
 * Two properties matter and both are structural:
 *
 *   1. The host must be one of Instagram's own. A link is never followed
 *      because it "looks like" Instagram, and never followed at all — the only
 *      URLs this project fetches media from are the ones the official API
 *      returned. See src/integrations/media-fetch.mjs.
 *
 *   2. Matching is by shortcode, not by string. The same post is reachable as
 *      /p/, /reel/, /reels/, /tv/, with or without the username segment, with
 *      or without a trailing slash, and with a share id glued on the end. Only
 *      the shortcode is stable across all of those, and it is what the API's
 *      own permalink carries too.
 */

/** Hosts we accept a link from. Anything else is refused without a request. */
const ALLOWED_HOSTS = Object.freeze([
  'instagram.com',
  'www.instagram.com',
  'm.instagram.com',
])

/** Path segments that introduce a shortcode. `reels` is the plural web route. */
const MEDIA_SEGMENTS = Object.freeze(['p', 'reel', 'reels', 'tv'])

/**
 * The canonical permalink shape the Graph API returns. We rebuild links into
 * it so a stored `normalizedPermalink` is comparable to an API `permalink`
 * without either side being trusted to have been tidy.
 */
const CANONICAL_HOST = 'www.instagram.com'

const SHORTCODE_PATTERN = /^[A-Za-z0-9_-]{5,64}$/

export class InvalidInstagramUrlError extends Error {
  constructor(message, {code = 'invalid_url'} = {}) {
    super(message)
    this.name = 'InvalidInstagramUrlError'
    this.code = code
  }
}

/**
 * `https://www.instagram.com/reel/ABC123/?igsh=...` -> `{shortcode, kind, permalink}`
 *
 * Throws InvalidInstagramUrlError with a message written for the editor: this
 * is the one error in the pipeline they are most likely to cause and most able
 * to fix.
 */
export function parseInstagramUrl(input) {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new InvalidInstagramUrlError('Paste an Instagram post or reel link.', {code: 'missing'})
  }

  let url
  try {
    url = new URL(input.trim())
  } catch {
    throw new InvalidInstagramUrlError(
      'That is not a web address. Copy the link from the post’s “…” menu.',
      {code: 'unparseable'},
    )
  }

  // http:// is refused rather than upgraded. An editor pasting a plain-http
  // Instagram link is a sign the link came from somewhere else.
  if (url.protocol !== 'https:') {
    throw new InvalidInstagramUrlError('The link must start with https://.', {code: 'not_https'})
  }

  if (!ALLOWED_HOSTS.includes(url.hostname.toLowerCase())) {
    throw new InvalidInstagramUrlError(
      `Only instagram.com links are accepted. This one points at ${url.hostname}.`,
      {code: 'host_not_allowed'},
    )
  }

  // A share link (instagram.com/share/...) resolves to the real post through a
  // redirect, and following it would mean fetching a URL a user supplied.
  // Asking for the real link costs the editor one click.
  const segments = url.pathname.split('/').filter(Boolean)
  const index = segments.findIndex((segment) => MEDIA_SEGMENTS.includes(segment.toLowerCase()))
  if (index === -1 || segments.length < index + 2) {
    throw new InvalidInstagramUrlError(
      'That link does not point at a single post or reel. Open the post, then use “Copy link”.',
      {code: 'not_a_media_url'},
    )
  }

  const kind = segments[index].toLowerCase() === 'reels' ? 'reel' : segments[index].toLowerCase()
  const shortcode = segments[index + 1]

  if (!SHORTCODE_PATTERN.test(shortcode)) {
    throw new InvalidInstagramUrlError('The post id in that link is not readable.', {
      code: 'bad_shortcode',
    })
  }

  return {
    shortcode,
    kind,
    // Rebuilt from parsed parts, never from the input string: query, fragment,
    // credentials, port and any stray path segments are dropped by construction
    // rather than by a list of things to strip.
    permalink: `https://${CANONICAL_HOST}/${kind}/${shortcode}/`,
  }
}

/** True when `input` is a link this project will accept. Never throws. */
export function isValidInstagramUrl(input) {
  try {
    parseInstagramUrl(input)
    return true
  } catch {
    return false
  }
}

/**
 * The shortcode of a permalink, or null.
 *
 * Used on the API side of the comparison, where a permalink that cannot be
 * parsed is a reason to skip an item rather than to fail a run.
 */
export function shortcodeOf(permalink) {
  try {
    return parseInstagramUrl(permalink).shortcode
  } catch {
    return null
  }
}

/**
 * Do these two links point at the same post?
 *
 * Case-sensitive on purpose: Instagram shortcodes are base64-ish and `Da...`
 * and `da...` are different posts.
 */
export function isSamePost(a, b) {
  const left = shortcodeOf(a)
  return left !== null && left === shortcodeOf(b)
}

export {ALLOWED_HOSTS as INSTAGRAM_ALLOWED_HOSTS}
