/**
 * Deciding what a sync would write — as data, before anything is written.
 *
 * `buildSyncPlan` is pure: same input, same plan, no I/O. That makes the
 * rules that matter testable without a network, a token or a dataset.
 *
 * Three rules are load-bearing:
 *
 *   1. Editorial fields are unreachable. A patch is assembled from an
 *      allow-list, and then checked again before it is returned.
 *   2. Nothing changed means nothing is written — no revision, no deploy.
 *   3. A document that is absent from the response produces NO ACTION. A
 *      partial API window is not evidence that a post was removed.
 */

import {
  EDITORIAL_DEFAULTS,
  assertNoEditorialFields,
  pickMachineFields,
  pickPatchableFields,
} from './field-ownership.mjs'
import {buildSocialPostId} from './ids.mjs'

export const SOCIAL_POST_TYPE = 'socialPost'

function indexExistingById(existing) {
  const byId = new Map()
  for (const doc of existing || []) {
    if (doc && typeof doc._id === 'string') byId.set(doc._id, doc)
  }
  return byId
}

/** A stored document counts as having a cover once it holds an asset reference. */
function hasCover(doc) {
  return Boolean(doc && doc.cover && doc.cover.asset)
}

/** Only the fields that actually differ, so an unchanged post writes nothing. */
function diffPatchableFields(incomingFields, existingDoc) {
  const candidate = pickPatchableFields(incomingFields)
  const changed = {}
  for (const [field, value] of Object.entries(candidate)) {
    if (existingDoc[field] !== value) changed[field] = value
  }
  return changed
}

/**
 * @param {object} args
 * @param {Array<{externalId: string, coverSourceUrl: string, fields: object}>} args.incoming
 *        Normalized items from `normalize.mjs`.
 * @param {Array<object>} args.existing
 *        socialPost documents already in the dataset.
 * @returns {{
 *   creates: Array<{_id: string, document: object, coverSourceUrl: string}>,
 *   patches: Array<{_id: string, set: object}>,
 *   coverRepairs: Array<{_id: string, coverSourceUrl: string}>,
 *   unchanged: string[],
 *   absent: string[],
 *   hasChanges: boolean
 * }}
 */
export function buildSyncPlan({incoming = [], existing = []} = {}) {
  if (!Array.isArray(incoming)) throw new TypeError('incoming must be an array')
  if (!Array.isArray(existing)) throw new TypeError('existing must be an array')

  const existingById = indexExistingById(existing)
  const seenIds = new Set()

  const creates = []
  const patches = []
  const coverRepairs = []
  const unchanged = []

  for (const item of incoming) {
    const id = buildSocialPostId(item.fields.platform, item.fields.externalId)
    seenIds.add(id)

    const existingDoc = existingById.get(id)

    if (!existingDoc) {
      // Editorial defaults are applied exactly once, at creation. From this
      // point on those four fields belong to a human.
      //
      // The incoming fields are filtered rather than spread as they arrive, so
      // an editorial key smuggled into a payload cannot reach the document.
      // Relying on the defaults spread to overwrite it would work today and
      // break the day someone reorders these two lines.
      creates.push({
        _id: id,
        document: {
          _id: id,
          _type: SOCIAL_POST_TYPE,
          ...pickMachineFields(item.fields),
          ...EDITORIAL_DEFAULTS,
        },
        coverSourceUrl: item.coverSourceUrl,
      })
      continue
    }

    const set = diffPatchableFields(item.fields, existingDoc)
    if (Object.keys(set).length > 0) {
      patches.push({_id: id, set: assertNoEditorialFields(set, `patch for ${id}`)})
    } else {
      unchanged.push(id)
    }

    // Repair path only: a document that somehow ended up without a cover gets
    // one. An existing cover is never replaced — platform media is immutable,
    // and re-uploading would churn assets and revisions for nothing.
    if (!hasCover(existingDoc) && item.coverSourceUrl) {
      coverRepairs.push({_id: id, coverSourceUrl: item.coverSourceUrl})
    }
  }

  // Present in the dataset, missing from this response. Recorded so a run can
  // be understood later, and then deliberately left alone. Note that no branch
  // in this function writes `archived` — that field belongs to a human.
  const absent = [...existingById.keys()].filter((id) => !seenIds.has(id))

  return {
    creates,
    patches,
    coverRepairs,
    unchanged,
    absent,
    hasChanges: creates.length > 0 || patches.length > 0 || coverRepairs.length > 0,
  }
}

/** Counts for logging. Kept next to the plan so the two cannot disagree. */
export function summarizePlan(plan) {
  return {
    created: plan.creates.length,
    patched: plan.patches.length,
    coverRepaired: plan.coverRepairs.length,
    unchanged: plan.unchanged.length,
    absent: plan.absent.length,
    hasChanges: plan.hasChanges,
  }
}
