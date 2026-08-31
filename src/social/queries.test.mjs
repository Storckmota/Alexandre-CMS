import assert from 'node:assert/strict'
import test from 'node:test'

import {EXISTING_POSTS_CLIENT_OPTIONS, EXISTING_POSTS_QUERY} from './queries.mjs'
import {buildSyncPlan} from './sync-plan.mjs'
import {rawMedia, storedDraft, storedPost} from './fixtures.mjs'
import {normalizeInstagramMedia} from './normalize.mjs'

/**
 * Regression guard for a gap the offline tests could not see.
 *
 * The draft reconciliation was written and tested against injected documents,
 * so it passed regardless of whether a real client would ever return a draft.
 * Checked against the live API, it would not have: every perspective except
 * 'raw' hides drafts, and the protection would have been dead code in
 * production while every test stayed green.
 */

test('the read perspective is the one that actually returns drafts', () => {
  assert.equal(
    EXISTING_POSTS_CLIENT_OPTIONS.perspective,
    'raw',
    "only perspective 'raw' lists drafts as separate documents; 'published', 'drafts' and the default all hide them",
  )
})

test('the sync never reads through the CDN', () => {
  // A cached read plans against stale data and re-applies patches.
  assert.equal(EXISTING_POSTS_CLIENT_OPTIONS.useCdn, false)
})

test('the client options cannot be edited at a distance', () => {
  assert.throws(() => {
    EXISTING_POSTS_CLIENT_OPTIONS.perspective = 'published'
  }, TypeError)
})

test('the query filters by type only, so drafts come back too', () => {
  // Under the raw perspective a draft keeps its _type and only its _id differs,
  // so a type filter returns both. A filter that excluded the drafts prefix
  // would silently switch the protection off.
  assert.equal(EXISTING_POSTS_QUERY, '*[_type == "socialPost"]')
  assert.equal(EXISTING_POSTS_QUERY.includes('!('), false, 'no exclusion clause')
  assert.equal(
    /drafts/.test(EXISTING_POSTS_QUERY) && /!=/.test(EXISTING_POSTS_QUERY),
    false,
    'the query must not exclude drafts',
  )
})

test('what the documented query returns is what the planner expects', () => {
  // The shape this query yields under the raw perspective: one published
  // document and one draft, side by side, as the live API returned them.
  const asReturnedByTheApi = [storedPost(), storedDraft({title: 'Curadoria humana'})]

  const plan = buildSyncPlan({
    incoming: [normalizeInstagramMedia(rawMedia({caption: 'edited on the platform'}))],
    existing: asReturnedByTheApi,
  })

  assert.deepEqual(
    plan.patches.map((p) => p.target).sort(),
    ['draft', 'published'],
    'both documents must be reconciled',
  )
})

test('dropping the drafts from the read is what breaks the protection', () => {
  // The failure mode this module exists to prevent, made concrete: give the
  // planner only what a default-perspective client would return, and the
  // stale draft is never touched.
  const publishedOnly = [storedPost()]

  const plan = buildSyncPlan({
    incoming: [normalizeInstagramMedia(rawMedia({caption: 'edited on the platform'}))],
    existing: publishedOnly,
  })

  assert.deepEqual(plan.patches.map((p) => p.target), ['published'])
})
