import assert from 'node:assert/strict'
import test from 'node:test'

import {rawMedia, storedPost} from './fixtures.mjs'
import {ABORT_REASON, SYNC_STATUS, runInstagramSync} from './run.mjs'

/** A run wired to fakes. Nothing here touches a network. */
function harness({media = [rawMedia()], existing = [], applyImpl} = {}) {
  const applied = []
  const deps = {
    fetchRecentMedia: async () => {
      if (media instanceof Error) throw media
      return media
    },
    loadExistingPosts: async () => {
      if (existing instanceof Error) throw existing
      return existing
    },
    applyPlan: async (plan) => {
      applied.push(plan)
      return applyImpl ? applyImpl(plan) : {ok: true}
    },
  }
  return {deps, applied}
}

test('a new post is applied and asks for a deploy', async () => {
  const {deps, applied} = harness()
  const result = await runInstagramSync(deps)

  assert.equal(result.status, SYNC_STATUS.APPLIED)
  assert.equal(result.summary.created, 1)
  assert.equal(result.deployRequired, true)
  assert.equal(applied.length, 1)
})

test('when nothing changed there is no write and no deploy', async () => {
  const {deps, applied} = harness({existing: [storedPost()]})
  const result = await runInstagramSync(deps)

  assert.equal(result.status, SYNC_STATUS.NO_CHANGES)
  assert.equal(result.deployRequired, false)
  assert.equal(applied.length, 0, 'applyPlan must not be called when there is nothing to write')
})

test('an empty response aborts without writing anything', async () => {
  const {deps, applied} = harness({media: [], existing: [storedPost()]})
  const result = await runInstagramSync(deps)

  assert.equal(result.status, SYNC_STATUS.ABORTED)
  assert.equal(result.reason, ABORT_REASON.EMPTY_RESPONSE)
  assert.equal(result.deployRequired, false)
  assert.equal(applied.length, 0)
})

test('a failing platform aborts without writing anything', async () => {
  const {deps, applied} = harness({
    media: new Error('502 Bad Gateway'),
    existing: [storedPost()],
  })
  const result = await runInstagramSync(deps)

  assert.equal(result.status, SYNC_STATUS.ABORTED)
  assert.equal(result.reason, ABORT_REASON.FETCH_FAILED)
  assert.equal(applied.length, 0)
})

test('a response that is not a list aborts without writing anything', async () => {
  const {deps, applied} = harness({media: {data: 'unexpected'}})
  const result = await runInstagramSync(deps)

  assert.equal(result.status, SYNC_STATUS.ABORTED)
  assert.equal(result.reason, ABORT_REASON.INVALID_RESPONSE)
  assert.equal(applied.length, 0)
})

test('a response of only malformed posts aborts without writing anything', async () => {
  const {deps, applied} = harness({media: [rawMedia({media_type: 'STORY'})]})
  const result = await runInstagramSync(deps)

  assert.equal(result.status, SYNC_STATUS.ABORTED)
  assert.equal(result.reason, ABORT_REASON.NO_USABLE_ITEMS)
  assert.equal(applied.length, 0)
})

test('a failure reading stored posts aborts without writing anything', async () => {
  const {deps, applied} = harness({existing: new Error('dataset unreachable')})
  const result = await runInstagramSync(deps)

  assert.equal(result.status, SYNC_STATUS.ABORTED)
  assert.equal(result.reason, ABORT_REASON.LOAD_FAILED)
  assert.equal(applied.length, 0)
})

test('one malformed post does not stop the good ones', async () => {
  const {deps} = harness({media: [rawMedia({id: '1'}), rawMedia({id: '2', media_type: 'STORY'})]})
  const result = await runInstagramSync(deps)

  assert.equal(result.status, SYNC_STATUS.APPLIED)
  assert.equal(result.summary.created, 1)
  assert.equal(result.normalizationErrors.length, 1)
})

test('a write failure is not swallowed', async () => {
  const {deps} = harness({
    applyImpl: () => {
      throw new Error('write rejected')
    },
  })

  await assert.rejects(() => runInstagramSync(deps), /write rejected/)
})

test('the run refuses to start without its dependencies', async () => {
  await assert.rejects(() => runInstagramSync(), TypeError)
  await assert.rejects(() => runInstagramSync({fetchRecentMedia: async () => []}), TypeError)
})

test('the module contains no network code of its own', async () => {
  // The safety property this phase depends on: the orchestrator cannot reach
  // Meta by accident, because every side effect arrives as an argument.
  const source = await import('node:fs/promises').then((fs) =>
    fs.readFile(new URL('./run.mjs', import.meta.url), 'utf8'),
  )

  for (const forbidden of ['fetch(', 'node:http', 'require(', 'graph.instagram.com']) {
    assert.equal(source.includes(forbidden), false, `run.mjs must not contain "${forbidden}"`)
  }
})
