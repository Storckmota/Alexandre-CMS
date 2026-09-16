import assert from 'node:assert/strict'
import test from 'node:test'

import {
  INSTAGRAM_ALLOWED_HOSTS,
  InvalidInstagramUrlError,
  isSamePost,
  isValidInstagramUrl,
  parseInstagramUrl,
  shortcodeOf,
} from './instagram-url.mjs'

test('a plain reel link is parsed into shortcode, kind and canonical permalink', () => {
  const parsed = parseInstagramUrl('https://www.instagram.com/reel/Dal4KnxRo1k/')
  assert.deepEqual(parsed, {
    shortcode: 'Dal4KnxRo1k',
    kind: 'reel',
    permalink: 'https://www.instagram.com/reel/Dal4KnxRo1k/',
  })
})

test('every shape of the same post normalises to the same shortcode', () => {
  const shapes = [
    'https://www.instagram.com/reel/Dal4KnxRo1k/',
    'https://www.instagram.com/reel/Dal4KnxRo1k',
    'https://instagram.com/reel/Dal4KnxRo1k/',
    'https://m.instagram.com/reel/Dal4KnxRo1k/',
    'https://www.instagram.com/reels/Dal4KnxRo1k/',
    'https://www.instagram.com/iamalexander.r/reel/Dal4KnxRo1k/',
    'https://www.instagram.com/reel/Dal4KnxRo1k/?igsh=MWx5eHo&utm_source=ig_web_copy_link',
    'https://www.instagram.com/reel/Dal4KnxRo1k/#comments',
    '  https://www.instagram.com/reel/Dal4KnxRo1k/  ',
  ]
  for (const shape of shapes) {
    assert.equal(shortcodeOf(shape), 'Dal4KnxRo1k', `failed on ${shape}`)
  }
})

test('tracking parameters never survive normalisation', () => {
  const {permalink} = parseInstagramUrl(
    'https://www.instagram.com/p/ABC12345/?igsh=SECRET&utm_campaign=x',
  )
  assert.equal(permalink, 'https://www.instagram.com/p/ABC12345/')
  assert.doesNotMatch(permalink, /igsh|utm_/)
})

test('credentials, ports and stray segments are dropped by reconstruction', () => {
  const {permalink} = parseInstagramUrl('https://user:pw@www.instagram.com/p/ABC12345/extra/')
  assert.equal(permalink, 'https://www.instagram.com/p/ABC12345/')
})

test('a link from any other host is refused without a request', () => {
  const hostile = [
    'https://instagram.com.evil.example/reel/Dal4KnxRo1k/',
    'https://evil.example/www.instagram.com/reel/Dal4KnxRo1k/',
    'https://not-instagram.com/reel/Dal4KnxRo1k/',
    'https://127.0.0.1/reel/Dal4KnxRo1k/',
    'https://169.254.169.254/latest/meta-data/',
    'https://localhost:8080/p/ABC12345/',
  ]
  for (const url of hostile) {
    assert.equal(isValidInstagramUrl(url), false, `${url} must be refused`)
  }
})

test('the host allow-list holds only Instagram’s own domains', () => {
  assert.deepEqual([...INSTAGRAM_ALLOWED_HOSTS].sort(), [
    'instagram.com',
    'm.instagram.com',
    'www.instagram.com',
  ])
})

test('non-https links are refused rather than upgraded', () => {
  assert.equal(isValidInstagramUrl('http://www.instagram.com/reel/Dal4KnxRo1k/'), false)
  assert.equal(isValidInstagramUrl('javascript:alert(1)'), false)
  assert.equal(isValidInstagramUrl('file:///etc/passwd'), false)
  assert.equal(isValidInstagramUrl('data:text/html,<script>'), false)
})

test('a profile, a share link or a bare domain is not a post', () => {
  for (const url of [
    'https://www.instagram.com/iamalexander.r/',
    'https://www.instagram.com/',
    'https://www.instagram.com/share/BAbC123/',
    'https://www.instagram.com/stories/iamalexander.r/123/',
    'https://www.instagram.com/reel/',
  ]) {
    assert.equal(isValidInstagramUrl(url), false, `${url} must be refused`)
  }
})

test('refusals carry a code and a sentence the editor can act on', () => {
  assert.throws(
    () => parseInstagramUrl('https://evil.example/reel/abc12345/'),
    (error) => {
      assert.ok(error instanceof InvalidInstagramUrlError)
      assert.equal(error.code, 'host_not_allowed')
      assert.match(error.message, /instagram\.com/)
      return true
    },
  )
  assert.throws(() => parseInstagramUrl(''), /Paste an Instagram post or reel link/)
  assert.throws(() => parseInstagramUrl(null), /Paste an Instagram post or reel link/)
  assert.throws(() => parseInstagramUrl('not a url'), /not a web address/)
})

test('two links match when they point at the same post, whatever their shape', () => {
  assert.ok(
    isSamePost(
      'https://www.instagram.com/reel/Dal4KnxRo1k/?igsh=x',
      'https://instagram.com/p/Dal4KnxRo1k',
    ),
    'the web route differs but the post is the same',
  )
  assert.equal(
    isSamePost(
      'https://www.instagram.com/reel/Dal4KnxRo1k/',
      'https://www.instagram.com/reel/dal4knxro1k/',
    ),
    false,
    'shortcodes are case-sensitive: these are two different posts',
  )
  assert.equal(isSamePost('https://evil.example/reel/Dal4KnxRo1k/', 'https://evil.example/reel/Dal4KnxRo1k/'), false)
})

test('shortcodeOf answers null instead of throwing, so one bad item cannot fail a run', () => {
  assert.equal(shortcodeOf('nonsense'), null)
  assert.equal(shortcodeOf(undefined), null)
})
