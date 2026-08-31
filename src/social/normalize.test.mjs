import assert from 'node:assert/strict'
import test from 'node:test'

import {rawMedia} from './fixtures.mjs'
import {
  INSTAGRAM_MEDIA_FIELDS,
  NormalizationError,
  normalizeInstagramMedia,
  normalizeInstagramMediaList,
} from './normalize.mjs'

test('the declared request fields are enough to normalize a post', () => {
  // Guards the contract the future platform client has to honour: asking for
  // exactly INSTAGRAM_MEDIA_FIELDS must produce a payload this parser accepts.
  const full = rawMedia()
  const onlyDeclared = Object.fromEntries(
    Object.entries(full).filter(([key]) => INSTAGRAM_MEDIA_FIELDS.includes(key)),
  )

  assert.deepEqual(Object.keys(onlyDeclared).sort(), Object.keys(full).sort())
  assert.doesNotThrow(() => normalizeInstagramMedia(onlyDeclared))
})

test('a video normalizes to machine fields plus a separate cover url', () => {
  const {externalId, fields, coverSourceUrl} = normalizeInstagramMedia(rawMedia())

  assert.equal(externalId, '17912345678901234')
  assert.deepEqual(fields, {
    platform: 'instagram',
    externalId: '17912345678901234',
    mediaType: 'VIDEO',
    caption: 'The vote over a 34-year landmark.',
    permalink: 'https://www.instagram.com/reel/Dal4KnxRo1k/',
    publishedAt: '2026-08-01T14:03:00.000Z',
  })
  // The signed CDN link is an instruction to fetch, never a stored value.
  assert.equal(coverSourceUrl, 'https://cdn.example.com/thumb.jpg?signed=1')
  assert.equal('cover' in fields, false)
  assert.equal('media_url' in fields, false)
})

test('a photo takes its cover from media_url', () => {
  const {coverSourceUrl} = normalizeInstagramMedia(
    rawMedia({media_type: 'IMAGE', thumbnail_url: undefined}),
  )
  assert.equal(coverSourceUrl, 'https://cdn.example.com/video.mp4?signed=1')
})

test('a carousel takes its cover from media_url', () => {
  const {fields, coverSourceUrl} = normalizeInstagramMedia(
    rawMedia({media_type: 'CAROUSEL_ALBUM', thumbnail_url: undefined}),
  )
  assert.equal(fields.mediaType, 'CAROUSEL_ALBUM')
  assert.equal(coverSourceUrl, 'https://cdn.example.com/video.mp4?signed=1')
})

test('a missing caption becomes an empty string, so a diff never flaps', () => {
  const {fields} = normalizeInstagramMedia(rawMedia({caption: undefined}))
  assert.equal(fields.caption, '')
})

test('timestamps are converted to ISO', () => {
  const {fields} = normalizeInstagramMedia(rawMedia({timestamp: '2026-01-02T03:04:05+0000'}))
  assert.equal(fields.publishedAt, '2026-01-02T03:04:05.000Z')
})

test('unusable payloads are refused', () => {
  const cases = {
    'unknown media type': {media_type: 'STORY'},
    'missing media type': {media_type: undefined},
    'missing permalink': {permalink: undefined},
    'non-http permalink': {permalink: 'javascript:alert(1)'},
    'unparseable timestamp': {timestamp: 'last tuesday'},
    'missing timestamp': {timestamp: undefined},
    'video without a thumbnail': {media_type: 'VIDEO', thumbnail_url: undefined},
    'photo without media_url': {media_type: 'IMAGE', media_url: undefined},
  }

  for (const [label, override] of Object.entries(cases)) {
    assert.throws(() => normalizeInstagramMedia(rawMedia(override)), NormalizationError, label)
  }
})

test('a non-object payload is refused', () => {
  assert.throws(() => normalizeInstagramMedia(null), NormalizationError)
  assert.throws(() => normalizeInstagramMedia('nope'), NormalizationError)
})

test('a batch keeps the good posts and reports the bad ones', () => {
  const {items, errors} = normalizeInstagramMediaList([
    rawMedia({id: '1'}),
    rawMedia({id: '2', media_type: 'STORY'}),
    rawMedia({id: '3'}),
  ])

  assert.deepEqual(
    items.map((i) => i.externalId),
    ['1', '3'],
  )
  assert.equal(errors.length, 1)
  assert.equal(errors[0].externalId, '2')
})

test('a duplicate id inside one response is reported rather than resolved silently', () => {
  const {items, errors} = normalizeInstagramMediaList([rawMedia({id: '1'}), rawMedia({id: '1'})])

  assert.equal(items.length, 1)
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /duplicate/)
})

test('a non-array batch is refused', () => {
  assert.throws(() => normalizeInstagramMediaList({}), NormalizationError)
})
