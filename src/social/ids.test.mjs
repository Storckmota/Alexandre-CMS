import assert from 'node:assert/strict'
import test from 'node:test'

import {
  InvalidExternalIdError,
  UnsupportedPlatformError,
  buildSocialPostId,
} from './ids.mjs'

test('the id is derived from the platform id and is stable', () => {
  assert.equal(
    buildSocialPostId('instagram', '17912345678901234'),
    'social.instagram.17912345678901234',
  )
  assert.equal(
    buildSocialPostId('instagram', '17912345678901234'),
    buildSocialPostId('instagram', '17912345678901234'),
  )
})

test('different posts never collide', () => {
  assert.notEqual(buildSocialPostId('instagram', '1'), buildSocialPostId('instagram', '2'))
})

test('an unmodelled platform is refused', () => {
  assert.throws(() => buildSocialPostId('tiktok', '123'), UnsupportedPlatformError)
})

test('an external id that cannot live inside a document id is refused', () => {
  // Characters outside Sanity's id charset would produce an id we could not
  // look up again reliably, which would break deduplication silently.
  for (const bad of ['abc/def', 'abc def', 'abc#1', 'abc.def', '']) {
    assert.throws(() => buildSocialPostId('instagram', bad), InvalidExternalIdError, `"${bad}"`)
  }
})

test('a non-string external id is refused', () => {
  assert.throws(() => buildSocialPostId('instagram', 12345), InvalidExternalIdError)
  assert.throws(() => buildSocialPostId('instagram', null), InvalidExternalIdError)
  assert.throws(() => buildSocialPostId('instagram', undefined), InvalidExternalIdError)
})

test('an absurdly long external id is refused', () => {
  assert.throws(() => buildSocialPostId('instagram', 'a'.repeat(129)), InvalidExternalIdError)
})

test('the id is never a draft id', () => {
  assert.equal(buildSocialPostId('instagram', '123').startsWith('drafts.'), false)
})
