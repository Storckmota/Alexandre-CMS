import assert from 'node:assert/strict'
import test from 'node:test'

import {
  InvalidIdempotencyKeyError,
  assertValidIdempotencyKey,
  buildArticleDraftId,
  buildArticlePublishedId,
  buildIngestionId,
  idempotencyKeyFromIngestionId,
  instagramIdempotencyKey,
  transcriptIdempotencyKey,
} from './ids.mjs'

test('the same Instagram post always produces the same job key', () => {
  assert.equal(instagramIdempotencyKey('Dal4KnxRo1k'), 'ig-Dal4KnxRo1k')
  assert.equal(
    buildIngestionId(instagramIdempotencyKey('Dal4KnxRo1k')),
    'ingestion.ig-Dal4KnxRo1k',
  )
})

test('a transcript key is built from supplied randomness and stays id-safe', () => {
  const key = transcriptIdempotencyKey('9f2c4a6e-1b3d-4f50-8a7c-2d1e0f9b8a76')
  assert.equal(key, 'tr-9f2c4a6e-1b3d-4f50-8a7c-2d1e0f9b8a76')
  assert.match(key, /^[A-Za-z0-9_-]+$/)
})

test('characters a document id cannot hold are stripped from the random part', () => {
  assert.equal(transcriptIdempotencyKey('ab/cd ef.gh'), 'tr-abcdefgh')
  assert.throws(() => transcriptIdempotencyKey(''), InvalidIdempotencyKeyError)
  assert.throws(() => transcriptIdempotencyKey(undefined), InvalidIdempotencyKeyError)
  // Randomness that is all punctuation leaves nothing usable behind.
  assert.throws(() => transcriptIdempotencyKey('///'), InvalidIdempotencyKeyError)
})

test('a key that could not be written verbatim is refused', () => {
  for (const bad of ['short', 'has space', 'has/slash', 'a'.repeat(200), '', null, 42]) {
    assert.throws(() => assertValidIdempotencyKey(bad), InvalidIdempotencyKeyError, String(bad))
  }
})

test('a job id round-trips back to its key', () => {
  const key = instagramIdempotencyKey('Dal4KnxRo1k')
  assert.equal(idempotencyKeyFromIngestionId(buildIngestionId(key)), key)
  assert.equal(idempotencyKeyFromIngestionId(`drafts.${buildIngestionId(key)}`), key)
  assert.equal(idempotencyKeyFromIngestionId('article.ingestion.tr-abcdefgh'), null)
  assert.equal(idempotencyKeyFromIngestionId(null), null)
})

test('an Instagram job addresses one article per post', () => {
  const job = {
    sourceType: 'instagram',
    idempotencyKey: 'ig-Dal4KnxRo1k',
    instagramExternalId: '17912345678901234',
  }
  assert.equal(buildArticlePublishedId(job), 'article.social.instagram.17912345678901234')
  assert.equal(buildArticleDraftId(job), 'drafts.article.social.instagram.17912345678901234')
})

test('a transcript job addresses one article per submission', () => {
  const job = {sourceType: 'transcript', idempotencyKey: 'tr-9f2c4a6e1b3d'}
  assert.equal(buildArticlePublishedId(job), 'article.ingestion.tr-9f2c4a6e1b3d')
  assert.equal(buildArticleDraftId(job), 'drafts.article.ingestion.tr-9f2c4a6e1b3d')
})

test('the article id is stable across runs, which is what makes a retry safe', () => {
  const job = {sourceType: 'transcript', idempotencyKey: 'tr-9f2c4a6e1b3d'}
  assert.equal(buildArticleDraftId(job), buildArticleDraftId({...job}))
})

test('an Instagram job cannot address an article before its media id is known', () => {
  assert.throws(
    () => buildArticlePublishedId({sourceType: 'instagram', idempotencyKey: 'ig-Dal4KnxRo1k'}),
    /instagramExternalId/,
  )
})

test('every id the automation can name is a draft id', () => {
  // The automation has no function that returns a published article id to
  // write to. `buildArticlePublishedId` exists only so the pipeline can ask
  // whether a human has already published, and `buildArticleDraftId` is the
  // only id ever passed to a write.
  for (const job of [
    {sourceType: 'transcript', idempotencyKey: 'tr-9f2c4a6e1b3d'},
    {sourceType: 'instagram', idempotencyKey: 'ig-Dal4KnxRo1k', instagramExternalId: '1791234'},
  ]) {
    assert.ok(buildArticleDraftId(job).startsWith('drafts.'))
  }
})
