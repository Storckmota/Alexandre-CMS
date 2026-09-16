import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_MAX_BYTES,
  HttpGuardError,
  assertFetchable,
  guardedFetch,
  hostAllowed,
  readBodyWithLimit,
} from './http.mjs'

const HOSTS = ['api.example.com', 'cdninstagram.com']

/** A fetch stand-in that records what it was asked for. */
function fakeFetch(responses) {
  const calls = []
  const queue = [...responses]
  const impl = async (url, options) => {
    calls.push({url, options})
    const next = queue.shift()
    if (!next) throw new Error(`unexpected request to ${url}`)
    return next
  }
  impl.calls = calls
  return impl
}

function response({status = 200, headers = {}, body = ''} = {}) {
  return new Response(body, {status, headers})
}

// -------------------------------------------------------------- allow-list

test('a subdomain of an allowed host is allowed; a lookalike is not', () => {
  assert.equal(hostAllowed('scontent.cdninstagram.com', HOSTS), true)
  assert.equal(hostAllowed('cdninstagram.com', HOSTS), true)
  assert.equal(hostAllowed('cdninstagram.com.evil.example', HOSTS), false)
  assert.equal(hostAllowed('evilcdninstagram.com', HOSTS), false)
})

test('anything but https on a named, allowed host is refused', () => {
  const refusals = [
    ['http://api.example.com/x', 'not_https'],
    ['https://evil.example/x', 'host_not_allowed'],
    ['https://127.0.0.1/x', 'ip_literal'],
    ['https://169.254.169.254/latest/meta-data/', 'ip_literal'],
    ['https://[::1]/x', 'ip_literal'],
    ['not a url', 'invalid_url'],
  ]
  for (const [url, code] of refusals) {
    assert.throws(
      () => assertFetchable(url, HOSTS),
      (error) => {
        assert.ok(error instanceof HttpGuardError, url)
        assert.equal(error.code, code, url)
        return true
      },
      url,
    )
  }
})

test('guardedFetch insists on being told which hosts are allowed', async () => {
  await assert.rejects(() => guardedFetch('https://api.example.com/x', {}), /allowedHosts is required/)
})

// --------------------------------------------------------------- redirects

test('a redirect within the allow-list is followed', async () => {
  const impl = fakeFetch([
    response({status: 302, headers: {location: 'https://cdninstagram.com/final'}}),
    response({body: 'ok'}),
  ])

  const result = await guardedFetch('https://api.example.com/start', {
    allowedHosts: HOSTS,
    fetchImpl: impl,
  })

  assert.equal(await result.text(), 'ok')
  assert.deepEqual(
    impl.calls.map((call) => call.url),
    ['https://api.example.com/start', 'https://cdninstagram.com/final'],
  )
})

test('a redirect that leaves the allow-list is refused, not followed', async () => {
  const impl = fakeFetch([
    response({status: 302, headers: {location: 'https://169.254.169.254/latest/meta-data/'}}),
  ])

  await assert.rejects(
    () => guardedFetch('https://api.example.com/start', {allowedHosts: HOSTS, fetchImpl: impl}),
    (error) => error.code === 'ip_literal',
  )
  assert.equal(impl.calls.length, 1, 'the second request was never made')
})

test('redirects are handled by us, not by the runtime', async () => {
  const impl = fakeFetch([response({body: 'ok'})])
  await guardedFetch('https://api.example.com/x', {allowedHosts: HOSTS, fetchImpl: impl})
  assert.equal(impl.calls[0].options.redirect, 'manual')
})

test('a redirect loop stops rather than spinning', async () => {
  const impl = fakeFetch(
    Array.from({length: 8}, () =>
      response({status: 302, headers: {location: 'https://api.example.com/again'}}),
    ),
  )

  await assert.rejects(
    () => guardedFetch('https://api.example.com/x', {allowedHosts: HOSTS, fetchImpl: impl}),
    /too many redirects/,
  )
  assert.ok(impl.calls.length <= 5)
})

// ------------------------------------------------------------------- limits

test('every request carries an abort signal', async () => {
  const impl = fakeFetch([response({body: 'ok'})])
  await guardedFetch('https://api.example.com/x', {allowedHosts: HOSTS, fetchImpl: impl})
  assert.ok(impl.calls[0].options.signal instanceof AbortSignal)
})

test('a body over the limit is refused while it streams, not after', async () => {
  const chunk = new Uint8Array(1024)
  let produced = 0
  const stream = new ReadableStream({
    pull(controller) {
      produced += 1
      // A stream that would never end. The cap has to stop it.
      controller.enqueue(chunk)
    },
  })

  await assert.rejects(
    () => readBodyWithLimit(new Response(stream), 4096),
    (error) => error.code === 'too_large',
  )
  assert.ok(produced < 100, 'reading stopped promptly rather than draining the stream')
})

test('a declared content-length over the limit is refused before reading', async () => {
  await assert.rejects(
    () =>
      readBodyWithLimit(
        new Response('x', {headers: {'content-length': String(DEFAULT_MAX_BYTES + 1)}}),
        DEFAULT_MAX_BYTES,
      ),
    (error) => error.code === 'too_large',
  )
})

test('a body inside the limit comes back whole', async () => {
  const bytes = await readBodyWithLimit(new Response('hello'), 1024)
  assert.equal(new TextDecoder().decode(bytes), 'hello')
})
