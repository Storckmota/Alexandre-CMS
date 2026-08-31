import assert from 'node:assert/strict'
import test from 'node:test'

import {EDITORIAL_FIELDS} from './field-ownership.mjs'
import {rawMedia, storedPost} from './fixtures.mjs'
import {normalizeInstagramMedia} from './normalize.mjs'
import {buildSyncPlan, summarizePlan} from './sync-plan.mjs'

const incomingFrom = (...overrides) => overrides.map((o) => normalizeInstagramMedia(rawMedia(o)))

// ---------------------------------------------------------------- required 1
test('a new post gets the deterministic document id', () => {
  const plan = buildSyncPlan({incoming: incomingFrom({}), existing: []})

  assert.equal(plan.creates.length, 1)
  assert.equal(plan.creates[0]._id, 'social.instagram.17912345678901234')
  assert.equal(plan.creates[0].document._id, 'social.instagram.17912345678901234')
  assert.equal(plan.creates[0].document._type, 'socialPost')
  assert.equal(plan.patches.length, 0)
})

test('a new post carries the cover source url and the editorial defaults', () => {
  const plan = buildSyncPlan({incoming: incomingFrom({}), existing: []})
  const {document, coverSourceUrl} = plan.creates[0]

  assert.equal(coverSourceUrl, 'https://cdn.example.com/thumb.jpg?signed=1')
  assert.equal(document.title, '')
  assert.equal(document.subtitle, '')
  assert.equal(document.featured, false)
  assert.equal(document.archived, false)
  // The cover is attached after upload, never guessed from the payload.
  assert.equal('cover' in document, false)
})

test('the same response applied twice creates the document only once', () => {
  const incoming = incomingFrom({})
  const first = buildSyncPlan({incoming, existing: []})
  assert.equal(first.creates.length, 1)

  const second = buildSyncPlan({incoming, existing: [storedPost()]})
  assert.equal(second.creates.length, 0)
  assert.equal(second.hasChanges, false)
})

// ---------------------------------------------------------------- required 2
test('a patch cannot reach the fields a human owns', () => {
  const curated = storedPost({
    title: 'Curadoria humana',
    subtitle: 'Escrito à mão',
    featured: true,
    archived: true,
    caption: 'stale caption',
  })

  const plan = buildSyncPlan({incoming: incomingFrom({}), existing: [curated]})

  assert.equal(plan.patches.length, 1)
  const {set} = plan.patches[0]

  for (const field of EDITORIAL_FIELDS) {
    assert.equal(field in set, false, `patch must not contain "${field}"`)
  }
  // The machine field it was allowed to fix is still fixed.
  assert.equal(set.caption, 'The vote over a 34-year landmark.')
})

test('editorial values in the incoming payload are dropped, not written', () => {
  // A hostile or careless payload claiming editorial ownership.
  const item = normalizeInstagramMedia(rawMedia({caption: 'new caption'}))
  item.fields.title = 'injected'
  item.fields.featured = true
  item.fields.archived = true

  const plan = buildSyncPlan({incoming: [item], existing: [storedPost()]})
  const {set} = plan.patches[0]

  assert.equal('title' in set, false)
  assert.equal('featured' in set, false)
  assert.equal('archived' in set, false)
  assert.equal(set.caption, 'new caption')
})

test('creating a document never inherits editorial values from the payload', () => {
  const item = normalizeInstagramMedia(rawMedia({}))
  item.fields.title = 'injected'
  item.fields.featured = true

  const plan = buildSyncPlan({incoming: [item], existing: []})

  assert.equal(plan.creates[0].document.title, '')
  assert.equal(plan.creates[0].document.featured, false)
})

// ---------------------------------------------------------------- required 3
test('a changed caption produces a patch containing only the caption', () => {
  const plan = buildSyncPlan({
    incoming: incomingFrom({caption: 'An edited caption.'}),
    existing: [storedPost()],
  })

  assert.equal(plan.patches.length, 1)
  assert.deepEqual(plan.patches[0].set, {caption: 'An edited caption.'})
  assert.equal(plan.hasChanges, true)
})

// ---------------------------------------------------------------- required 4
test('an unchanged post writes nothing at all', () => {
  const plan = buildSyncPlan({incoming: incomingFrom({}), existing: [storedPost()]})

  assert.equal(plan.creates.length, 0)
  assert.equal(plan.patches.length, 0)
  assert.equal(plan.coverRepairs.length, 0)
  assert.deepEqual(plan.unchanged, ['social.instagram.17912345678901234'])
  assert.equal(plan.hasChanges, false)
})

// ---------------------------------------------------------------- required 5
test('a post missing from a partial response is left completely alone', () => {
  const stored = [
    storedPost(),
    storedPost({_id: 'social.instagram.999', externalId: '999', featured: true}),
  ]

  const plan = buildSyncPlan({incoming: incomingFrom({}), existing: stored})

  // Recorded for observability...
  assert.deepEqual(plan.absent, ['social.instagram.999'])
  // ...and acted on in no way whatsoever.
  assert.equal(plan.creates.length, 0)
  assert.equal(plan.patches.length, 0)
  assert.equal(plan.coverRepairs.length, 0)
  assert.equal(plan.hasChanges, false)

  const everythingWritten = JSON.stringify([plan.creates, plan.patches, plan.coverRepairs])
  assert.equal(everythingWritten.includes('archived'), false)
})

// ------------------------------------------------------------------- extras
test('an existing cover is never replaced', () => {
  const plan = buildSyncPlan({
    incoming: incomingFrom({caption: 'changed'}),
    existing: [storedPost()],
  })

  assert.equal(plan.coverRepairs.length, 0)
  assert.equal('cover' in plan.patches[0].set, false)
})

test('a document that lost its cover is repaired', () => {
  const plan = buildSyncPlan({
    incoming: incomingFrom({}),
    existing: [storedPost({cover: undefined})],
  })

  assert.deepEqual(plan.coverRepairs, [
    {
      _id: 'social.instagram.17912345678901234',
      coverSourceUrl: 'https://cdn.example.com/thumb.jpg?signed=1',
    },
  ])
  assert.equal(plan.hasChanges, true)
})

test('identity fields are never patched even if the payload disagrees', () => {
  const item = normalizeInstagramMedia(rawMedia({}))
  const plan = buildSyncPlan({
    incoming: [item],
    // A stored document whose identity fields somehow differ from the payload.
    existing: [storedPost({platform: 'instagram', externalId: '17912345678901234'})],
  })

  assert.equal(plan.patches.length, 0)
  const allSets = plan.patches.map((p) => Object.keys(p.set)).flat()
  assert.equal(allSets.includes('platform'), false)
  assert.equal(allSets.includes('externalId'), false)
})

test('several posts at once split correctly into create, patch and unchanged', () => {
  const incoming = [
    normalizeInstagramMedia(rawMedia({})), // unchanged
    normalizeInstagramMedia(rawMedia({id: '222', caption: 'edited'})), // patch
    normalizeInstagramMedia(rawMedia({id: '333'})), // create
  ]
  const existing = [
    storedPost(),
    storedPost({_id: 'social.instagram.222', externalId: '222', caption: 'old'}),
  ]

  const plan = buildSyncPlan({incoming, existing})

  assert.deepEqual(summarizePlan(plan), {
    created: 1,
    patched: 1,
    coverRepaired: 0,
    unchanged: 1,
    absent: 0,
    hasChanges: true,
  })
})

test('malformed arguments are rejected rather than silently treated as empty', () => {
  assert.throws(() => buildSyncPlan({incoming: null, existing: []}), TypeError)
  assert.throws(() => buildSyncPlan({incoming: [], existing: 'nope'}), TypeError)
})
