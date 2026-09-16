import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

import {INSTAGRAM_MEDIA_FIELDS} from '../social/normalize.mjs'
import {
  DEFAULT_MAX_PAGES,
  createInstagramClient,
  toPipelineMedia,
} from './instagram-client.mjs'
import {
  DEFAULT_API_VERSION,
  GRAPH_HOST,
  REQUIRED_SCOPE,
  buildGraphUrl,
  describeToken,
  readInstagramConfig,
} from './instagram-auth.mjs'

const ENV = {
  IG_ACCESS_TOKEN: 'IGQVJXtoken-value-that-is-long-enough',
  IG_USER_ID: '17841400000000000',
}

function rawMedia(shortcode, overrides = {}) {
  return {
    id: `179123456789${shortcode.length}`,
    caption: 'A caption.',
    media_type: 'VIDEO',
    media_url: 'https://scontent.cdninstagram.com/v/video.mp4?signed=1',
    thumbnail_url: 'https://scontent.cdninstagram.com/v/thumb.jpg?signed=1',
    permalink: `https://www.instagram.com/reel/${shortcode}/`,
    timestamp: '2026-08-01T14:03:00+0000',
    ...overrides,
  }
}

/** A fetch stand-in serving a fixed set of pages. */
function pagedFetch(pages) {
  const calls = []
  const impl = async (url) => {
    calls.push(url)
    const page = pages[calls.length - 1]
    if (!page) throw new Error(`unexpected page ${calls.length}`)
    return new Response(JSON.stringify(page), {
      status: 200,
      headers: {'content-type': 'application/json'},
    })
  }
  impl.calls = calls
  return impl
}

// ---------------------------------------------------------------- the shape

test('there is no scraping path anywhere in the integration', async () => {
  const client = await readFile(new URL('./instagram-client.mjs', import.meta.url), 'utf8')
  const auth = await readFile(new URL('./instagram-auth.mjs', import.meta.url), 'utf8')

  for (const [name, source] of [['client', client], ['auth', auth]]) {
    // No HTML parsing, no browser, no third-party resolver, and no request to
    // instagram.com itself — only the Graph host.
    assert.doesNotMatch(source, /cheerio|jsdom|puppeteer|playwright|__a=1|window\.|document\./, name)
    assert.doesNotMatch(source, /https:\/\/(www\.)?instagram\.com/, name)
  }

  assert.match(client, /allowedHosts: ALLOWED_HOSTS/)
  assert.match(client, /const ALLOWED_HOSTS = Object\.freeze\(\[GRAPH_HOST\]\)/)
})

test('the current scope is used, and the deprecated ones are absent', async () => {
  const auth = await readFile(new URL('./instagram-auth.mjs', import.meta.url), 'utf8')
  assert.equal(REQUIRED_SCOPE, 'instagram_business_basic')
  // The old `business_basic` / `business_content_publish` family is deprecated.
  assert.doesNotMatch(auth, /['"]business_(basic|content_publish|manage_comments|manage_insights)['"]/)
})

test('only one authentication strategy is implemented', async () => {
  const auth = await readFile(new URL('./instagram-auth.mjs', import.meta.url), 'utf8')
  assert.equal(GRAPH_HOST, 'graph.instagram.com')
  // graph.facebook.com appears in the comment explaining the road not taken,
  // and nowhere in the code.
  const code = auth
    .split('\n')
    .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('/*'))
    .join('\n')
  assert.doesNotMatch(code, /graph\.facebook\.com/)
})

// ------------------------------------------------------------ configuration

test('missing credentials are reported, not thrown', () => {
  const config = readInstagramConfig({})
  assert.equal(config.configured, false)
  assert.deepEqual(config.missing, ['IG_ACCESS_TOKEN', 'IG_USER_ID'])
})

test('the API version is configurable and has a default', () => {
  assert.equal(readInstagramConfig(ENV).apiVersion, DEFAULT_API_VERSION)
  assert.equal(readInstagramConfig({...ENV, IG_API_VERSION: 'v24.0'}).apiVersion, 'v24.0')
})

test('a token is described without being disclosed', () => {
  const described = describeToken(ENV.IG_ACCESS_TOKEN)
  assert.equal(described, 'set')
  assert.doesNotMatch(described, /IGQVJX/)
  assert.equal(describeToken(''), 'not set')
})

test('the request asks for exactly the fields the normaliser reads', () => {
  const url = new URL(
    buildGraphUrl({
      config: readInstagramConfig(ENV),
      path: '123/media',
      params: {fields: INSTAGRAM_MEDIA_FIELDS.join(','), limit: 50},
    }),
  )

  assert.equal(url.host, GRAPH_HOST)
  assert.deepEqual(url.searchParams.get('fields').split(','), [...INSTAGRAM_MEDIA_FIELDS])
  assert.equal(url.searchParams.get('access_token'), ENV.IG_ACCESS_TOKEN)
})

test('nothing beyond those fields is requested', () => {
  // Every extra field is personal data this project has no use for.
  assert.deepEqual([...INSTAGRAM_MEDIA_FIELDS], [
    'id',
    'caption',
    'media_type',
    'media_url',
    'thumbnail_url',
    'permalink',
    'timestamp',
  ])
})

// ------------------------------------------------------------------ lookups

test('a permalink is found by paging until it appears', async () => {
  const impl = pagedFetch([
    {data: [rawMedia('AAAAAAA'), rawMedia('BBBBBBB')], paging: {next: `https://${GRAPH_HOST}/p2`}},
    {data: [rawMedia('CCCCCCC')], paging: {next: `https://${GRAPH_HOST}/p3`}},
    {data: [rawMedia('Dal4KnxRo1k')]},
  ])

  const client = createInstagramClient({env: ENV, fetchImpl: impl})
  const media = await client.fetchMediaByPermalink({
    permalink: 'https://www.instagram.com/reel/Dal4KnxRo1k/',
  })

  assert.equal(media.externalId, '17912345678911')
  assert.equal(media.permalink, 'https://www.instagram.com/reel/Dal4KnxRo1k/')
  assert.equal(impl.calls.length, 3)
})

test('a link in another shape still matches the API’s own permalink', async () => {
  const impl = pagedFetch([{data: [rawMedia('Dal4KnxRo1k')]}])
  const client = createInstagramClient({env: ENV, fetchImpl: impl})

  const media = await client.fetchMediaByPermalink({
    permalink: 'https://instagram.com/p/Dal4KnxRo1k?igsh=tracking',
  })
  assert.ok(media, 'a /p/ link and a /reel/ permalink are the same post')
})

test('a post that is not on the account comes back as null, not as an error', async () => {
  const impl = pagedFetch([{data: [rawMedia('AAAAAAA')]}])
  const client = createInstagramClient({env: ENV, fetchImpl: impl})

  const media = await client.fetchMediaByPermalink({
    permalink: 'https://www.instagram.com/reel/ZZZZZZZ/',
  })
  assert.equal(media, null, 'null is the answer "not ours", which the pipeline turns into a fallback')
})

test('paging stops at the cap rather than walking an entire account', async () => {
  const impl = pagedFetch(
    Array.from({length: DEFAULT_MAX_PAGES + 4}, (_, index) => ({
      data: [rawMedia(`PAGE${index}00`)],
      paging: {next: `https://${GRAPH_HOST}/p${index + 2}`},
    })),
  )

  const client = createInstagramClient({env: ENV, fetchImpl: impl})
  const media = await client.fetchMediaByPermalink({
    permalink: 'https://www.instagram.com/reel/NOTTHERE/',
  })

  assert.equal(media, null)
  assert.equal(impl.calls.length, DEFAULT_MAX_PAGES)
})

test('paging follows the cursor Meta returns rather than an offset we compute', async () => {
  const impl = pagedFetch([
    {data: [rawMedia('AAAAAAA')], paging: {next: `https://${GRAPH_HOST}/cursor-token`}},
    {data: [rawMedia('Dal4KnxRo1k')]},
  ])

  const client = createInstagramClient({env: ENV, fetchImpl: impl})
  await client.fetchMediaByPermalink({permalink: 'https://www.instagram.com/reel/Dal4KnxRo1k/'})

  assert.equal(impl.calls[1], `https://${GRAPH_HOST}/cursor-token`)
})

test('an unauthorised response is not retried, an outage is', async () => {
  const failing = (status) => async () => new Response('{}', {status})

  for (const [status, code, retryable] of [
    [401, 'instagram_unauthorized', false],
    [403, 'instagram_unauthorized', false],
    [500, 'instagram_unavailable', true],
    [429, 'instagram_unavailable', true],
  ]) {
    const client = createInstagramClient({env: ENV, fetchImpl: failing(status)})
    await assert.rejects(
      () => client.fetchMediaByPermalink({permalink: 'https://www.instagram.com/reel/AAAAAAA/'}),
      (error) => {
        assert.equal(error.code, code, String(status))
        assert.equal(error.retryable, retryable, String(status))
        // The upstream body never travels with the error.
        assert.doesNotMatch(error.message, /\d{3}/)
        return true
      },
    )
  }
})

test('an unconfigured client says so instead of guessing', async () => {
  const client = createInstagramClient({env: {}, fetchImpl: async () => {
    throw new Error('no request should ever be made')
  }})

  assert.equal(client.configured, false)
  await assert.rejects(
    () => client.fetchMediaByPermalink({permalink: 'https://www.instagram.com/reel/AAAAAAA/'}),
    (error) => error.code === 'instagram_not_configured',
  )
})

test('a link that is not a post is refused before any request', async () => {
  const client = createInstagramClient({
    env: ENV,
    fetchImpl: async () => {
      throw new Error('no request should ever be made')
    },
  })

  await assert.rejects(
    () => client.fetchMediaByPermalink({permalink: 'https://evil.example/reel/AAAAAAA/'}),
    (error) => error.code === 'invalid_instagram_url',
  )
})

// ------------------------------------------------------------- normalisation

test('only the seven fields survive into the pipeline’s shape', () => {
  const media = toPipelineMedia({...rawMedia('AAAAAAA'), username: 'iamalexander.r', owner: {id: 'x'}})
  assert.deepEqual(Object.keys(media).sort(), [
    'caption',
    'externalId',
    'mediaType',
    'mediaUrl',
    'permalink',
    'publishedAt',
    'thumbnailUrl',
  ])
  assert.equal(media.publishedAt, '2026-08-01T14:03:00.000Z')
})

test('a post with no caption normalises to an empty string, not null', () => {
  assert.equal(toPipelineMedia(rawMedia('AAAAAAA', {caption: undefined})).caption, '')
})
