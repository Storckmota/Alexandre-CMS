/**
 * The feed sync's side effects, backed by the same client the ingestion uses.
 *
 * `runInstagramSync` has been finished and tested since the first pass; what
 * it lacked was a platform to talk to. This supplies one — and supplies the
 * *same* one, which is the point of the file existing here rather than inside
 * the sync: one Instagram client, one set of guards, one normaliser. The two
 * flows differ in what they ask for (a whole feed, or one post), not in the
 * rules they follow.
 *
 * Nothing about the plan is decided here. `buildSyncPlan` already worked out
 * what to write and proved that no editorial field is in it; this applies that
 * plan and nothing else.
 */

import {assertNoEditorialFields} from '../social/field-ownership.mjs'
import {EXISTING_POSTS_QUERY} from '../social/queries.mjs'
import {TARGET} from '../social/sync-plan.mjs'
import {downloadMedia} from './media-fetch.mjs'

/**
 * @param {object} deps
 * @param {import('@sanity/client').SanityClient} deps.client
 *        must be built with the options in src/social/queries.mjs — a default
 *        client returns no drafts, which silently disables the stale-draft
 *        protection
 * @param {object} deps.instagram   createInstagramClient(...)
 * @param {typeof fetch} [deps.fetchImpl]
 * @param {object} [deps.logger]
 */
export function createSocialSyncEffects({
  client,
  instagram,
  fetchImpl = globalThis.fetch,
  logger = {info() {}, warn() {}, error() {}},
}) {
  /**
   * Copy a platform image into Sanity.
   *
   * Platform CDN links are signed and expire within days, so a cover has to be
   * stored rather than referenced. Sanity deduplicates by content hash, so the
   * same image arriving twice is one asset.
   */
  async function uploadCover(url) {
    const {bytes, contentType, filename} = await downloadMedia({url, expect: 'image', fetchImpl})
    const asset = await client.assets.upload('image', Buffer.from(bytes), {filename, contentType})
    return {_type: 'image', asset: {_type: 'reference', _ref: asset._id}}
  }

  return {
    fetchRecentMedia: () => instagram.fetchRecentMedia(),

    loadExistingPosts: () => client.fetch(EXISTING_POSTS_QUERY),

    /**
     * Apply a plan as one transaction.
     *
     * All of it or none of it: a run that created three documents and then
     * failed to patch the fourth would leave the dataset in a state no later
     * run reasons about, because "created" and "up to date" would no longer
     * mean the same thing.
     *
     * The cover uploads happen first, outside the transaction, because an
     * asset upload is not a mutation and cannot be part of one. An orphaned
     * asset from a failed run is harmless; a half-applied plan is not.
     */
    async applyPlan(plan) {
      const transaction = client.transaction()

      for (const create of plan.creates) {
        const document = {...create.document}
        if (create.coverSourceUrl) {
          try {
            document.cover = await uploadCover(create.coverSourceUrl)
          } catch (error) {
            // A post without a cover is worth having; the repair path in
            // buildSyncPlan will try again on the next run.
            logger.warn(`social ${create._id}: cover could not be copied`, error)
          }
        }
        transaction.createIfNotExists(document)
      }

      for (const patch of plan.patches) {
        transaction.patch(patch._id, {
          // Checked once more at the boundary. buildSyncPlan already makes an
          // editorial field impossible to include; this is the last place it
          // could be introduced by a future refactor.
          set: assertNoEditorialFields(patch.set, `patch for ${patch._id}`),
        })
      }

      for (const repair of plan.coverRepairs) {
        try {
          transaction.patch(repair._id, {set: {cover: await uploadCover(repair.coverSourceUrl)}})
        } catch (error) {
          logger.warn(`social ${repair._id}: cover repair failed`, error)
        }
      }

      const result = await transaction.commit({visibility: 'async'})

      logger.info(
        `social sync applied: ${plan.creates.length} created, ${plan.patches.length} patched ` +
          `(${plan.patches.filter((patch) => patch.target === TARGET.DRAFT).length} drafts)`,
      )

      return {transactionId: result.transactionId}
    },
  }
}
