import assert from 'node:assert/strict'
import test from 'node:test'

import {EDITORIAL_FIELDS} from './field-ownership.mjs'
import {rawMedia, storedDraft, storedPost} from './fixtures.mjs'
import {normalizeInstagramMedia} from './normalize.mjs'
import {TARGET, buildSyncPlan, summarizePlan} from './sync-plan.mjs'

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
      target: TARGET.PUBLISHED,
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
    patchedDrafts: 0,
    coverRepaired: 0,
    unchanged: 1,
    absent: 0,
    hasChanges: true,
  })
})

// --------------------------------------------------------------------- drafts
//
// Social posts use the normal draft -> Publish flow, so an editor curating a
// title creates a draft holding a copy of the machine fields too. If the sync
// ignored it, publishing that draft later would roll the machine fields back.

test('with no draft, only the published document is patched', () => {
  const plan = buildSyncPlan({
    incoming: incomingFrom({caption: 'An edited caption.'}),
    existing: [storedPost()],
  })

  assert.equal(plan.patches.length, 1)
  assert.equal(plan.patches[0]._id, 'social.instagram.17912345678901234')
  assert.equal(plan.patches[0].target, TARGET.PUBLISHED)
  assert.equal(
    plan.patches.some((patch) => patch._id.startsWith('drafts.')),
    false,
  )
})

test('with a draft, the same machine patch reaches both documents', () => {
  const plan = buildSyncPlan({
    incoming: incomingFrom({caption: 'An edited caption.'}),
    existing: [storedPost(), storedDraft({title: 'Título editado pelo Alexander'})],
  })

  const published = plan.patches.find((patch) => patch.target === TARGET.PUBLISHED)
  const draft = plan.patches.find((patch) => patch.target === TARGET.DRAFT)

  assert.ok(published, 'the published document must be patched')
  assert.ok(draft, 'the draft must be patched')
  assert.equal(published._id, 'social.instagram.17912345678901234')
  assert.equal(draft._id, 'drafts.social.instagram.17912345678901234')
  assert.deepEqual(draft.set, published.set)
  assert.deepEqual(draft.set, {caption: 'An edited caption.'})
})

test('the curation held in a draft survives the sync untouched', () => {
  const curatedDraft = storedDraft({
    title: 'Título editado pelo Alexander',
    subtitle: 'Linha de apoio escrita à mão',
    featured: true,
    archived: true,
  })

  const plan = buildSyncPlan({
    incoming: incomingFrom({caption: 'An edited caption.'}),
    existing: [storedPost(), curatedDraft],
  })

  for (const patch of plan.patches) {
    for (const field of EDITORIAL_FIELDS) {
      assert.equal(field in patch.set, false, `${patch._id} must not write "${field}"`)
    }
  }

  // Nothing anywhere in the plan mentions the curated values.
  const everythingWritten = JSON.stringify(plan.patches.concat(plan.creates, plan.coverRepairs))
  assert.equal(everythingWritten.includes('Título editado pelo Alexander'), false)
  assert.equal(everythingWritten.includes('Linha de apoio'), false)
})

test('a draft opened before an earlier sync is brought up to date on its own', () => {
  // The case a shared patch would miss: the published document is already
  // current, so it needs nothing, while the draft still holds the old caption.
  const plan = buildSyncPlan({
    incoming: incomingFrom({}),
    existing: [storedPost(), storedDraft({caption: 'stale caption from when the draft was opened'})],
  })

  assert.equal(plan.patches.length, 1)
  assert.equal(plan.patches[0].target, TARGET.DRAFT)
  assert.deepEqual(plan.patches[0].set, {caption: 'The vote over a 34-year landmark.'})
  assert.equal(plan.hasChanges, true)
  assert.deepEqual(plan.unchanged, [])
})

test('a draft that is already current is left alone', () => {
  const plan = buildSyncPlan({
    incoming: incomingFrom({}),
    existing: [storedPost(), storedDraft({title: 'Curadoria em andamento'})],
  })

  assert.equal(plan.patches.length, 0)
  assert.equal(plan.hasChanges, false)
  assert.deepEqual(plan.unchanged, ['social.instagram.17912345678901234'])
})

test('a draft is never reported as an absent post', () => {
  const plan = buildSyncPlan({
    incoming: incomingFrom({}),
    existing: [
      storedPost(),
      storedDraft(),
      storedPost({_id: 'social.instagram.999', externalId: '999'}),
      storedDraft({_id: 'social.instagram.999', externalId: '999'}),
    ],
  })

  // Only the published id of the post missing from the response.
  assert.deepEqual(plan.absent, ['social.instagram.999'])
})

test('a draft missing its cover is repaired alongside the published document', () => {
  const plan = buildSyncPlan({
    incoming: incomingFrom({}),
    existing: [storedPost(), storedDraft({cover: undefined})],
  })

  assert.deepEqual(plan.coverRepairs, [
    {
      _id: 'drafts.social.instagram.17912345678901234',
      target: TARGET.DRAFT,
      coverSourceUrl: 'https://cdn.example.com/thumb.jpg?signed=1',
    },
  ])
})

test('draft patches are counted separately in the summary', () => {
  const plan = buildSyncPlan({
    incoming: incomingFrom({caption: 'changed'}),
    existing: [storedPost(), storedDraft()],
  })

  const summary = summarizePlan(plan)
  assert.equal(summary.patched, 1)
  assert.equal(summary.patchedDrafts, 1)
})

test('malformed arguments are rejected rather than silently treated as empty', () => {
  assert.throws(() => buildSyncPlan({incoming: null, existing: []}), TypeError)
  assert.throws(() => buildSyncPlan({incoming: [], existing: 'nope'}), TypeError)
})
