import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildUniqueSlug,
  isHumanEdited,
  mapGeneratedArticleToSanity,
  slugify,
} from './article-mapper.mjs'
import {generatedArticle, ingestionJob} from './fixtures.mjs'
import {validateGeneratedArticle} from './generated-article.mjs'

const GENERATED = validateGeneratedArticle(generatedArticle())
const DRAFT_ID = 'drafts.article.ingestion.tr-9f2c4a6e1b3d4f50'
const NOW = () => new Date('2026-09-10T12:00:00.000Z')

function map(overrides = {}) {
  return mapGeneratedArticleToSanity({
    generated: GENERATED,
    job: ingestionJob(),
    draftId: DRAFT_ID,
    now: NOW,
    ...overrides,
  })
}

// ------------------------------------------------------------------- slugs

test('slugify produces a URL segment', () => {
  assert.equal(slugify('Miami’s Café Problem — 2026!'), 'miamis-cafe-problem-2026')
  assert.equal(slugify('   '), '')
  assert.equal(slugify(null), '')
  assert.ok(slugify('x'.repeat(200)).length <= 96)
})

test('a taken slug is never claimed twice', () => {
  const taken = new Set(['the-maintenance-is-the-product', 'the-maintenance-is-the-product-2'])
  assert.equal(
    buildUniqueSlug('The maintenance is the product', (slug) => taken.has(slug)),
    'the-maintenance-is-the-product-3',
  )
})

test('a title with nothing sluggable still produces a slug', () => {
  assert.equal(buildUniqueSlug('!!! ???'), 'article')
})

// ------------------------------------------------------------------ mapping

test('the mapper produces a savable article draft', () => {
  const {document} = map()

  assert.equal(document._id, DRAFT_ID)
  assert.equal(document._type, 'article')
  assert.equal(document.title, 'The maintenance is the product')
  assert.deepEqual(document.slug, {_type: 'slug', current: 'the-maintenance-is-the-product'})
  assert.equal(document.kicker, 'Market note')
  assert.ok(document.excerpt.length > 0 && document.excerpt.length <= 240)
  assert.equal(document.category, 'market')
  assert.equal(document.publishedAt, '2026-09-10T12:00:00.000Z')
  assert.equal(document.featured, false)
  assert.ok(Array.isArray(document.body) && document.body.length > 0)
})

test('the mapper refuses to address anything but a draft', () => {
  assert.throws(
    () => map({draftId: 'article.ingestion.tr-9f2c4a6e1b3d4f50'}),
    /refusing to map an article onto a published id/,
  )
})

test('absent optional fields are left out rather than written empty', () => {
  const generated = validateGeneratedArticle(
    generatedArticle({kicker: null, seoTitle: null, seoDescription: null}),
  )
  const {document} = map({generated})

  assert.equal('kicker' in document, false)
  assert.equal('seoTitle' in document, false)
  assert.equal('seoDescription' in document, false)
})

test('the same input always produces the same document', () => {
  assert.deepEqual(map().document, map().document)
})

// ------------------------------------------------------------------- covers

test('a cover with a description is complete', () => {
  const result = map({cover: {assetId: 'image-abc-800x600-jpg', alt: 'An empty lobby'}})

  assert.deepEqual(result.document.coverImage, {
    _type: 'image',
    asset: {_type: 'reference', _ref: 'image-abc-800x600-jpg'},
    alt: 'An empty lobby',
  })
  assert.equal(result.coverMissing, false)
  assert.equal(result.coverAltMissing, false)
})

test('a cover with no description is reported, and no description is invented', () => {
  const result = map({cover: {assetId: 'image-abc-800x600-jpg'}})

  assert.equal(result.document.coverImage.alt, undefined)
  assert.equal(result.coverAltMissing, true)
  // The article schema requires alternative text, so the draft is knowingly
  // not publishable until a person writes one. That is the correct outcome.
})

test('no cover at all is reported and leaves the field unset', () => {
  const result = map()
  assert.equal(result.document.coverImage, undefined)
  assert.equal(result.coverMissing, true)
})

// -------------------------------------------------------------- provenance

test('a draft at the revision the run wrote is untouched', () => {
  assert.equal(isHumanEdited({_rev: 'r1'}, 'r1'), false)
})

test('any other revision means a person has been in there', () => {
  assert.equal(isHumanEdited({_rev: 'r2'}, 'r1'), true)
})

test('no recorded revision means treat it as somebody’s work', () => {
  // Asymmetric costs: a refused regeneration is an inconvenience, an
  // overwritten edit is lost writing.
  assert.equal(isHumanEdited({_rev: 'r1'}, undefined), true)
  assert.equal(isHumanEdited({_rev: 'r1'}, ''), true)
})

test('a draft that does not exist is not an edit', () => {
  assert.equal(isHumanEdited(null, 'r1'), false)
})
