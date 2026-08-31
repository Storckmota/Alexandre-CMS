/**
 * The shape of a sync run — without the platform.
 *
 * This module performs no I/O of its own. Everything that touches the network
 * arrives as an injected function, which is why the real Instagram client can
 * stay unwritten until the Meta discovery phase decides how we authenticate,
 * and why the whole decision flow is testable with plain objects today.
 *
 * It is also the safety property the current phase depends on: there is no
 * HTTP code here, so this cannot call Meta by accident.
 *
 *   runInstagramSync({fetchRecentMedia, loadExistingPosts, applyPlan})
 *
 *   fetchRecentMedia()   -> Promise<Array>   raw media objects from the platform
 *   loadExistingPosts()  -> Promise<Array>   socialPost documents already stored,
 *                                            INCLUDING drafts. Use the query and
 *                                            client options in queries.mjs: a
 *                                            default Sanity client returns no
 *                                            drafts at all, which switches off
 *                                            the protection in sync-plan.mjs
 *                                            without failing anything
 *   applyPlan(plan)      -> Promise<any>     performs the writes described by the plan
 */

import {normalizeInstagramMediaList} from './normalize.mjs'
import {buildSyncPlan, summarizePlan} from './sync-plan.mjs'

export const SYNC_STATUS = Object.freeze({
  APPLIED: 'applied',
  NO_CHANGES: 'no-changes',
  ABORTED: 'aborted',
})

/** Why a run stopped without writing anything. */
export const ABORT_REASON = Object.freeze({
  FETCH_FAILED: 'fetch-failed',
  INVALID_RESPONSE: 'invalid-response',
  EMPTY_RESPONSE: 'empty-response',
  NO_USABLE_ITEMS: 'no-usable-items',
  LOAD_FAILED: 'load-failed',
})

const noopLogger = {info() {}, warn() {}, error() {}}

function requireFunction(value, name) {
  if (typeof value !== 'function') {
    throw new TypeError(`runInstagramSync: "${name}" must be a function`)
  }
  return value
}

function aborted(reason, detail, extra = {}) {
  return {status: SYNC_STATUS.ABORTED, reason, detail, deployRequired: false, ...extra}
}

export async function runInstagramSync({
  fetchRecentMedia,
  loadExistingPosts,
  applyPlan,
  logger = noopLogger,
} = {}) {
  requireFunction(fetchRecentMedia, 'fetchRecentMedia')
  requireFunction(loadExistingPosts, 'loadExistingPosts')
  requireFunction(applyPlan, 'applyPlan')

  // ---- 1. Read the platform. An outage here is an expected condition, not a
  // bug: we stop, write nothing, and leave the site exactly as it was.
  let raw
  try {
    raw = await fetchRecentMedia()
  } catch (error) {
    logger.error('sync aborted: fetching media failed', error)
    return aborted(ABORT_REASON.FETCH_FAILED, error.message)
  }

  if (!Array.isArray(raw)) {
    logger.error('sync aborted: media response was not an array')
    return aborted(ABORT_REASON.INVALID_RESPONSE, `expected an array, received ${typeof raw}`)
  }

  // An empty list is far more likely to be a permissions or token problem than
  // an account with no posts, and acting on it could only ever remove things.
  if (raw.length === 0) {
    logger.error('sync aborted: media response was empty')
    return aborted(ABORT_REASON.EMPTY_RESPONSE, 'the platform returned no media')
  }

  // ---- 2. Normalize. A single malformed post is reported, not fatal.
  const {items, errors: normalizationErrors} = normalizeInstagramMediaList(raw)
  for (const error of normalizationErrors) {
    logger.warn(`skipping post ${error.externalId ?? '(unknown id)'}: ${error.message}`)
  }
  if (items.length === 0) {
    logger.error('sync aborted: no usable posts in the response')
    return aborted(ABORT_REASON.NO_USABLE_ITEMS, 'every post in the response failed to normalize', {
      normalizationErrors,
    })
  }

  // ---- 3. Read what we already store.
  let existing
  try {
    existing = await loadExistingPosts()
  } catch (error) {
    logger.error('sync aborted: loading stored posts failed', error)
    return aborted(ABORT_REASON.LOAD_FAILED, error.message, {normalizationErrors})
  }

  // ---- 4. Decide, then write only if there is something to write.
  const plan = buildSyncPlan({incoming: items, existing})
  const summary = summarizePlan(plan)

  if (!plan.hasChanges) {
    logger.info('nothing changed; no writes and no deploy', summary)
    return {
      status: SYNC_STATUS.NO_CHANGES,
      plan,
      summary,
      normalizationErrors,
      deployRequired: false,
    }
  }

  // A write failure is a real error rather than an expected upstream outage,
  // so it is deliberately not caught here: it propagates and the run goes red.
  const result = await applyPlan(plan)
  logger.info('sync applied', summary)

  return {
    status: SYNC_STATUS.APPLIED,
    plan,
    summary,
    normalizationErrors,
    result,
    deployRequired: true,
  }
}
