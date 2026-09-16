/**
 * The only place this project makes an outbound request.
 *
 * Every integration goes through `guardedFetch`, and it refuses by default:
 * a host that is not on a list, a redirect that leaves that list, a response
 * larger than a cap, a body that never ends. Those are the four ways a fetch
 * driven by remote input turns into a problem, and each is closed here rather
 * than remembered at five call sites.
 *
 * ---------------------------------------------------------------------------
 * What this does and does not protect against
 * ---------------------------------------------------------------------------
 * The host allow-list is the real protection, and it is enforced against the
 * URL of every hop, not just the first. A redirect is followed only when its
 * destination is also on the list, which is what stops "the API returned a
 * link" from becoming "we fetched whatever that link pointed at".
 *
 * It does NOT resolve DNS and check the resulting address. A hostile
 * `*.cdninstagram.com` record pointing at 169.254.169.254 would still be
 * fetched. Closing that needs a custom agent that pins the resolved address,
 * which is a real amount of machinery; the reason it is out of scope is that
 * the allow-listed hosts are Meta's and OpenAI's, and an attacker who can
 * change those records has a much better attack available. Literal IP hosts
 * are refused outright, since nothing legitimate here uses one.
 */

/** No single request may run longer than this. */
export const DEFAULT_TIMEOUT_MS = 30_000

/** Nor return more than this. Streaming stops the moment the cap is passed. */
export const DEFAULT_MAX_BYTES = 25 * 1024 * 1024

/** How many hops a redirect chain may take before we stop believing in it. */
const MAX_REDIRECTS = 3

export class HttpGuardError extends Error {
  constructor(message, {code}) {
    super(message)
    this.name = 'HttpGuardError'
    this.code = code
  }
}

/** True when `hostname` is exactly one of `hosts`, or a subdomain of one. */
export function hostAllowed(hostname, hosts) {
  const host = String(hostname || '').toLowerCase()
  return hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}

/** Refuses anything that is not an https URL on an allowed, named host. */
export function assertFetchable(rawUrl, allowedHosts) {
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    throw new HttpGuardError('not a URL', {code: 'invalid_url'})
  }

  if (url.protocol !== 'https:') {
    throw new HttpGuardError(`refusing a non-https URL (${url.protocol})`, {code: 'not_https'})
  }

  // A literal address bypasses the whole point of naming hosts, and nothing
  // this project talks to is reachable that way.
  if (/^\[|^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname)) {
    throw new HttpGuardError('refusing a literal IP address', {code: 'ip_literal'})
  }

  if (!hostAllowed(url.hostname, allowedHosts)) {
    throw new HttpGuardError(`refusing a request to ${url.hostname}`, {code: 'host_not_allowed'})
  }

  return url
}

/**
 * Fetch, with the guards.
 *
 * @param {string} rawUrl
 * @param {object} options
 * @param {string[]} options.allowedHosts   required; there is no default
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.timeoutMs]
 * @param {string} [options.method]
 * @param {Record<string,string>} [options.headers]
 * @param {BodyInit} [options.body]
 */
export async function guardedFetch(
  rawUrl,
  {
    allowedHosts,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    method = 'GET',
    headers,
    body,
  },
) {
  if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) {
    throw new TypeError('guardedFetch: allowedHosts is required')
  }

  let target = assertFetchable(rawUrl, allowedHosts).toString()

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    let response
    let location
    try {
      const timedOut = new Promise((_, reject) => controller.signal.addEventListener("abort", () => reject(new HttpGuardError("Request timed out", {code:"timeout"})), {once:true}))
      response = await Promise.race([fetchImpl(target, {method, headers, body, redirect:"manual", signal:controller.signal}), timedOut])
      location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null
      if (!location) {
        const bytes = await Promise.race([readBodyWithLimit(response), timedOut])
        return new Response([204,205,304].includes(response.status) ? null : bytes, {status:response.status, statusText:response.statusText, headers:response.headers})
      }
      if (response.body) await response.body.cancel()
    } finally {
      clearTimeout(timer)
      controller.abort()
    }
    // Relative redirects are resolved against the current URL, then checked
    // exactly like a fresh request would be.
    target = assertFetchable(new URL(location, target).toString(), allowedHosts).toString()
  }

  throw new HttpGuardError('too many redirects', {code: 'too_many_redirects'})
}

/**
 * Read a response body, stopping the moment it exceeds `maxBytes`.
 *
 * Checking `content-length` first is not enough: it is a claim by the server,
 * and a body with no length header at all is normal. So the stream is measured
 * as it arrives and abandoned when it grows too large, which bounds memory
 * whatever the other end does.
 */
export async function readBodyWithLimit(response, maxBytes = DEFAULT_MAX_BYTES) {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new HttpGuardError(`response declares ${declared} bytes, over the ${maxBytes} limit`, {
      code: 'too_large',
    })
  }

  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer())
    if (buffer.byteLength > maxBytes) {
      throw new HttpGuardError('response is over the size limit', {code: 'too_large'})
    }
    return buffer
  }

  const chunks = []
  let total = 0
  const reader = response.body.getReader()

  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        throw new HttpGuardError(`response exceeded the ${maxBytes} byte limit`, {code: 'too_large'})
      }
      chunks.push(value)
    }
  } finally {
    // Releasing the lock lets the connection be torn down rather than left
    // draining a body nobody is going to read.
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }

  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}
