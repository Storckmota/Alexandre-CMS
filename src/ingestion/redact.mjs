/**
 * What may be written to a log.
 *
 * Three things must never appear in one, and each has a different reason:
 *
 *   tokens        — Instagram puts `access_token` in the query string, so a
 *                   logged request URL is a logged credential
 *   transcripts   — Alexander's unedited speech, and the personal detail in
 *                   it, is not log material
 *   media         — bytes in a log are useless and enormous
 *
 * The helpers here are the only sanctioned way to put any of those near a
 * logger. They are deliberately lossy: a length and a shape are enough to
 * debug a pipeline, and nothing shorter than the content itself can leak it.
 */

/** Query-string keys whose values are credentials wherever they appear. */
const SECRET_PARAMS = ['access_token', 'token', 'key', 'api_key', 'signature', 'sig']

/**
 * A URL reduced to origin and path.
 *
 * The whole query string is dropped rather than filtered, because a CDN link
 * signed by Meta carries its authorization across several undocumented
 * parameters and an allow-list of names would age badly.
 */
export function redactUrl(value) {
  if (typeof value !== 'string' || value === '') return '(no url)'
  try {
    const url = new URL(value)
    const suffix = url.search ? '?(query redacted)' : ''
    return `${url.origin}${url.pathname}${suffix}`
  } catch {
    return '(unparseable url)'
  }
}

/** A free-text value reduced to a measurement. Never returns any of the text. */
export function summarizeText(value) {
  if (typeof value !== 'string') return {present: false}
  const trimmed = value.trim()
  if (trimmed === '') return {present: false}
  return {
    present: true,
    characters: trimmed.length,
    words: trimmed.split(/\s+/).length,
  }
}

/** A binary payload reduced to a measurement. */
export function summarizeBytes(value, contentType) {
  const bytes =
    value == null
      ? 0
      : typeof value.byteLength === 'number'
        ? value.byteLength
        : typeof value.length === 'number'
          ? value.length
          : 0
  return {bytes, contentType: typeof contentType === 'string' ? contentType : null}
}

/**
 * Last-resort scrubbing for a string that is about to be logged.
 *
 * Everything above is preferable: this is the net under the trapeze, for
 * messages assembled somewhere we do not control, such as an exception thrown
 * by a fetch implementation.
 */
export function scrub(value) {
  if (typeof value !== 'string') return value
  let out = value

  // Bearer headers and OpenAI-style keys, wherever they were interpolated.
  out = out.replace(/\bBearer\s+[\w.\-]+/gi, 'Bearer (redacted)')
  out = out.replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '(redacted key)')

  // `access_token=...` and friends, in a query string or a form body.
  for (const param of SECRET_PARAMS) {
    out = out.replace(new RegExp(`([?&#]${param}=)[^&\s]+`, 'gi'), '$1(redacted)')
  }

  // Any remaining long opaque run. Instagram tokens are ~200 characters of
  // base64url and match nothing else we would want to read in a log.
  out = out.replace(/\b[A-Za-z0-9_-]{60,}\b/g, '(redacted)')

  return out
}

/**
 * Wrap a logger so everything passing through it is scrubbed.
 *
 * Used at the edges — the worker and the Function — so that a `console` handed
 * to the pipeline cannot print a raw upstream message by accident.
 */
export function safeLogger(logger = console) {
  const wrap =
    (level) =>
    (...args) => {
      if (typeof logger[level] !== 'function') return
      logger[level](...args.map((arg) => (typeof arg === 'string' ? scrub(arg) : typeof arg === 'number' || typeof arg === 'boolean' ? arg : '(details omitted)')))
    }
  return {info: wrap('info'), warn: wrap('warn'), error: wrap('error')}
}
