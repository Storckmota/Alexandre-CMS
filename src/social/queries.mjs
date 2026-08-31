/**
 * How the sync must read what is already stored.
 *
 * These constants exist because of something the offline tests could not
 * catch. `buildSyncPlan` keeps an editor's draft in step with the platform,
 * but only if it is handed the drafts in the first place — and a Sanity client
 * does not return them by default.
 *
 * Measured against the real API (project jzyfrwem, @sanity/client 8.4.0,
 * apiVersion 2026-08-01), querying `*[_type == "socialPost"]` returns:
 *
 *   (no perspective set) -> published only
 *   perspective: 'published' -> published only
 *   perspective: 'drafts'    -> published only (drafts overlaid, not listed)
 *   perspective: 'raw'       -> BOTH, as separate documents   <- what we need
 *
 * With any other setting the stale-draft protection would compile, pass every
 * test, and quietly do nothing in production: no draft would ever appear in
 * `existing`, so no draft would ever be patched.
 */

/** Client options the sync's read must use. */
export const EXISTING_POSTS_CLIENT_OPTIONS = Object.freeze({
  // 'raw' lists drafts as documents of their own rather than overlaying them.
  perspective: 'raw',
  // Never the CDN: a sync that reads a cached copy can plan against stale data
  // and write patches that were already applied.
  useCdn: false,
})

/**
 * Every stored social post, published and draft alike.
 *
 * Under the raw perspective a draft is a document whose `_id` carries the
 * `drafts.` prefix and whose `_type` is unchanged, so a plain type filter
 * returns both. `buildSyncPlan` pairs them up by id.
 */
export const EXISTING_POSTS_QUERY = '*[_type == "socialPost"]'
