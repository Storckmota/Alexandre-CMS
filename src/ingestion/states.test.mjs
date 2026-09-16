import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ALLOWED_TRANSITIONS,
  InvalidTransitionError,
  STATUS,
  STATUSES,
  assertTransition,
  canRequeue,
  canTransition,
  isInFlight,
  isReviewable,
} from './states.mjs'

test('every status has a transition list, and every target is a real status', () => {
  for (const status of STATUSES) {
    assert.ok(
      Array.isArray(ALLOWED_TRANSITIONS[status]),
      `${status} has no entry in ALLOWED_TRANSITIONS`,
    )
    for (const target of ALLOWED_TRANSITIONS[status]) {
      assert.ok(STATUSES.includes(target), `${status} -> ${target} names a status that does not exist`)
    }
  }
})

test('the statuses are exactly the ones the model calls for', () => {
  assert.deepEqual(
    [...STATUSES].sort(),
    [
      'analyzing_media',
      'failed',
      'fetching_source',
      'generating',
      'input_required',
      'needs_cover',
      'needs_input',
      'queued',
      'ready_for_review',
      'transcribing',
    ],
    'the status list changed — the Studio labels and the site expectations depend on it',
  )
})

test('no status carries the editorial published/draft fact', () => {
  // That belongs to Sanity, on the article, decided by a human pressing
  // Publish. A status called "published" here would be a second source of
  // truth for it, and the two would eventually disagree.
  for (const status of STATUSES) {
    assert.doesNotMatch(status, /publish|live|online/i)
  }
})

test('the happy path is walkable end to end', () => {
  const path = [
    STATUS.QUEUED,
    STATUS.FETCHING_SOURCE,
    STATUS.TRANSCRIBING,
    STATUS.GENERATING,
    STATUS.READY_FOR_REVIEW,
  ]
  for (let i = 0; i < path.length - 1; i += 1) {
    assert.ok(canTransition(path[i], path[i + 1]), `${path[i]} -> ${path[i + 1]} should be allowed`)
  }
})

test('a supplied transcript may skip the transcription step', () => {
  assert.ok(canTransition(STATUS.FETCHING_SOURCE, STATUS.GENERATING))
})

test('a finished job cannot be moved anywhere', () => {
  for (const status of STATUSES) {
    assert.equal(
      canTransition(STATUS.READY_FOR_REVIEW, status),
      false,
      `ready_for_review -> ${status} must not be allowed: reprocessing must never reopen a reviewed job`,
    )
  }
})

test('a running job cannot be claimed again', () => {
  for (const running of [STATUS.FETCHING_SOURCE, STATUS.TRANSCRIBING, STATUS.GENERATING]) {
    assert.equal(canTransition(running, running), false, `${running} -> ${running} must be refused`)
    assert.equal(canTransition(running, STATUS.FETCHING_SOURCE) && running !== STATUS.QUEUED, false)
    assert.ok(isInFlight(running))
  }
  assert.equal(isInFlight(STATUS.QUEUED), false)
})

test('nothing jumps straight from queued to a finished state', () => {
  assert.equal(canTransition(STATUS.QUEUED, STATUS.READY_FOR_REVIEW), false)
  assert.equal(canTransition(STATUS.QUEUED, STATUS.NEEDS_COVER), false)
})

test('a run that finds the article already drafted may finish at the source step', () => {
  // The idempotency check happens before transcription and generation, so the
  // cheap path out of a repeated run ends here rather than pretending to
  // walk through two steps it did not perform.
  assert.ok(canTransition(STATUS.FETCHING_SOURCE, STATUS.READY_FOR_REVIEW))
  assert.ok(canTransition(STATUS.FETCHING_SOURCE, STATUS.NEEDS_COVER))
})

test('generating never returns to fetching or transcribing', () => {
  assert.equal(canTransition(STATUS.GENERATING, STATUS.FETCHING_SOURCE), false)
  assert.equal(canTransition(STATUS.GENERATING, STATUS.TRANSCRIBING), false)
})

test('assertTransition throws on an invalid move and returns the target on a valid one', () => {
  assert.equal(assertTransition(STATUS.QUEUED, STATUS.FETCHING_SOURCE), STATUS.FETCHING_SOURCE)
  assert.throws(
    () => assertTransition(STATUS.READY_FOR_REVIEW, STATUS.QUEUED),
    InvalidTransitionError,
  )
  assert.throws(() => assertTransition('nonsense', STATUS.QUEUED), InvalidTransitionError)
})

test('a job with a draft to look at counts as reviewable', () => {
  assert.ok(isReviewable(STATUS.READY_FOR_REVIEW))
  assert.ok(isReviewable(STATUS.NEEDS_COVER), 'needs_cover still has a draft a human can open')
  assert.equal(isReviewable(STATUS.FAILED), false)
})

test('retry is offered on retryable failures and refused on the rest', () => {
  assert.ok(canRequeue({status: STATUS.FAILED, lastError: {retryable: true}}))
  assert.equal(canRequeue({status: STATUS.FAILED, lastError: {retryable: false}}), false)
  assert.equal(
    canRequeue({status: STATUS.FAILED}),
    false,
    'a failure with no recorded verdict is not assumed retryable',
  )
  assert.ok(canRequeue({status: STATUS.INPUT_REQUIRED}))
  assert.ok(canRequeue({status: STATUS.NEEDS_COVER}), 'attaching a cover and re-running is normal')
  assert.equal(canRequeue({status: STATUS.READY_FOR_REVIEW}), false)
  assert.equal(canRequeue({status: STATUS.GENERATING}), false)
  assert.equal(canRequeue(null), false)
})
