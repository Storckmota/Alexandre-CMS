/**
 * Deciding what a sync would write — as data, before anything is written.
 *
 * `buildSyncPlan` is pure: same input, same plan, no I/O. That makes the
 * rules that matter testable without a network, a token or a dataset.
 *
 * Four rules are load-bearing:
 *
 *   1. Editorial fields are unreachable. A patch is assembled from an
 *      allow-list, and then checked again before it is returned.
 *   2. Nothing changed means nothing is written — no revision, no deploy.
 *   3. A document that is absent from the response produces NO ACTION. A
 *      partial API window is not evidence that a post was removed.
 *   4. When an unpublished draft exists, its machine fields are kept current
 *      too — see below.
 *
 * ---------------------------------------------------------------------------
 * Drafts
 * ---------------------------------------------------------------------------
 * Social posts use the normal edit -> draft -> Publish flow, so curating a
 * title creates `drafts.social.instagram.<id>` holding a copy of the whole
 * document — machine fields included. Left alone, that copy goes stale, and
 * publishing it weeks later would quietly roll `caption`, `permalink`,
 * `mediaType`, `publishedAt` and `cover` back to what they were when the draft
 * was opened.
 *
 * So when a draft exists it receives the machine-field patch as well. Its diff
 * is computed against the draft's own values rather than reusing the published
 * document's patch: the two are identical in the ordinary case, and differ in
 * exactly the case that matters — a draft opened before an earlier sync, whose
 * published document is already current while the draft is not. Reusing the
 * published patch would produce an empty patch there and leave the stale copy
 * in place.
 *
 * Editorial fields are never touched, on either document. The draft is where
 * the editor's work lives, so it is the last place that may be overwritten.
 */

import {
  EDITORIAL_DEFAULTS,
  assertNoEditorialFields,
  pickMachineFields,
  pickPatchableFields,
} from './field-ownership.mjs'
import {buildSocialPostId, draftIdFor, isDraftId} from './ids.mjs'

export const SOCIAL_POST_TYPE = 'socialPost'

/** Which document a write is aimed at. */
export const TARGET = Object.freeze({PUBLISHED: 'published', DRAFT: 'draft'})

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
 *        socialPost documents already in the dataset. Must include drafts:
 *        the query has to ask for `drafts.social.*` alongside the published
 *        documents, or stale drafts will not be seen.
 * @returns {{
 *   creates: Array<{_id: string, document: object, coverSourceUrl: string}>,
 *   patches: Array<{_id: string, target: string, set: object}>,
 *   coverRepairs: Array<{_id: string, target: string, coverSourceUrl: string}>,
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

  /**
   * Bring one stored document — published or draft — in line with the payload.
   * Returns true when it needed anything.
   */
  const reconcile = (storedDoc, item, target) => {
    let touched = false

    const set = diffPatchableFields(item.fields, storedDoc)
    if (Object.keys(set).length > 0) {
      patches.push({
        _id: storedDoc._id,
        target,
        set: assertNoEditorialFields(set, `patch for ${storedDoc._id}`),
      })
      touched = true
    }

    // Repair path only: a document that somehow ended up without a cover gets
    // one. An existing cover is never replaced — platform media is immutable,
    // and re-uploading would churn assets and revisions for nothing.
    if (!hasCover(storedDoc) && item.coverSourceUrl) {
      coverRepairs.push({_id: storedDoc._id, target, coverSourceUrl: item.coverSourceUrl})
      touched = true
    }

    return touched
  }

  for (const item of incoming) {
    const id = buildSocialPostId(item.fields.platform, item.fields.externalId)
    seenIds.add(id)

    const existingDoc = existingById.get(id)
    const existingDraft = existingById.get(draftIdFor(id))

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
      // A draft without a published document should not exist — creation is
      // blocked in the Studio — but if one is ever there, it is reconciled
      // rather than left holding values the new document will not have.
      if (existingDraft) reconcile(existingDraft, item, TARGET.DRAFT)
      continue
    }

    const touchedPublished = reconcile(existingDoc, item, TARGET.PUBLISHED)
    const touchedDraft = existingDraft ? reconcile(existingDraft, item, TARGET.DRAFT) : false

    if (!touchedPublished && !touchedDraft) unchanged.push(id)
  }

  // Present in the dataset, missing from this response. Recorded so a run can
  // be understood later, and then deliberately left alone. Note that no branch
  // in this function writes `archived` — that field belongs to a human.
  //
  // Only published ids are reported: a draft is an edit of a document, not a
  // post of its own, so listing it separately would double-count.
  const absent = [...existingById.keys()].filter((id) => !isDraftId(id) && !seenIds.has(id))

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
  const patchedDrafts = plan.patches.filter((patch) => patch.target === TARGET.DRAFT).length
  return {
    created: plan.creates.length,
    patched: plan.patches.length - patchedDrafts,
    patchedDrafts,
    coverRepaired: plan.coverRepairs.length,
    unchanged: plan.unchanged.length,
    absent: plan.absent.length,
    hasChanges: plan.hasChanges,
  }
}
