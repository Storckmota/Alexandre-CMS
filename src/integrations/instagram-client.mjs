/**
 * Reading Alexander's own media, through Meta's own API.
 *
 * ---------------------------------------------------------------------------
 * There is no scraping here, and that is structural
 * ---------------------------------------------------------------------------
 * The only host this module will contact is `graph.instagram.com`, enforced by
 * `guardedFetch`'s allow-list rather than by intention. There is no HTML
 * parser, no browser, no third-party resolver service, and no code path that
 * fetches `instagram.com` itself. A pasted link is never followed: it is
 * reduced to a shortcode, and the shortcode is matched against the permalinks
 * the API returns for the connected account.
 *
 * That has a consequence worth stating plainly, because it will look like a
 * bug the first time it happens: a link to somebody else's post cannot be
 * processed. It is not on the connected account's media edge, so it is not
 * found, and the honest answer is to ask the editor for a transcript. The
 * alternative — fetching the public page — is exactly the thing this design
 * refuses to do.
 *
 * ---------------------------------------------------------------------------
 * Finding one post
 * ---------------------------------------------------------------------------
 * Meta's API has no "get media by permalink" endpoint, so the media edge is
 * paged through and permalinks are compared. Pages are capped, because an
 * account with years of posts should not turn one submission into forty
 * requests: a link that is not in the recent window is reported as not found,
 * with the same fallback.
 */

import {shortcodeOf} from '../ingestion/instagram-url.mjs'
import {IngestionError, STAGE} from '../ingestion/errors.mjs'
import {INSTAGRAM_MEDIA_FIELDS} from '../social/normalize.mjs'
import {GRAPH_HOST, buildGraphUrl, readInstagramConfig} from './instagram-auth.mjs'
import {guardedFetch} from './http.mjs'

/** Items per page. Meta's maximum for this edge is 100; 50 keeps responses small. */
export const DEFAULT_PAGE_SIZE = 50

/** How many pages a single lookup may walk. */
export const DEFAULT_MAX_PAGES = 6

/** Only these hosts, ever. */
const ALLOWED_HOSTS = Object.freeze([GRAPH_HOST])

/**
 * One raw media object from the edge -> the shape the pipeline expects.
 *
 * Deliberately narrow: only the seven fields in `INSTAGRAM_MEDIA_FIELDS` are
 * requested and only these are kept. `mediaUrl` and `thumbnailUrl` are signed,
 * short-lived links — a fetch instruction for this minute, never a stored
 * value.
 */
export function toPipelineMedia(raw) {
  if (!raw || typeof raw !== 'object') return null
  return {
    externalId: String(raw.id ?? ''),
    mediaType: raw.media_type ?? null,
    caption: typeof raw.caption === 'string' ? raw.caption : '',
    permalink: raw.permalink ?? null,
    publishedAt: raw.timestamp ? new Date(raw.timestamp).toISOString() : null,
    mediaUrl: raw.media_url ?? null,
    thumbnailUrl: raw.thumbnail_url ?? null,
  }
}

/** Turn a Graph API failure into one of our codes, without carrying its text. */
function graphError(status) {
  if (status === 401 || status === 403) {
    return new IngestionError('instagram_unauthorized', {
      stage: STAGE.SOURCE,
      detail: `graph responded ${status}`,
    })
  }
  return new IngestionError('instagram_unavailable', {
    stage: STAGE.SOURCE,
    detail: `graph responded ${status}`,
  })
}

/**
 * @param {object} [deps]
 * @param {object} [deps.env]
 * @param {typeof fetch} [deps.fetchImpl]
 * @param {number} [deps.pageSize]
 * @param {number} [deps.maxPages]
 * @param {object} [deps.logger]
 */
export function createInstagramClient({
  env = process.env,
  fetchImpl = globalThis.fetch,
  pageSize = DEFAULT_PAGE_SIZE,
  maxPages = DEFAULT_MAX_PAGES,
  logger = {info() {}, warn() {}, error() {}},
} = {}) {
  const config = readInstagramConfig(env)

  async function getJson(url) {
    const response = await guardedFetch(url, {allowedHosts: ALLOWED_HOSTS, fetchImpl})
    if (!response.ok) throw graphError(response.status)
    return response.json()
  }

  /**
   * Walk the media edge, newest first, yielding raw items page by page.
   *
   * Paging follows `paging.next` — the cursor Meta returns — rather than an
   * offset we compute, so a post published mid-walk cannot make the walk skip
   * or repeat an item.
   */
  async function* iterateMedia({limit = pageSize, pages = maxPages} = {}) {
    let url = buildGraphUrl({
      config,
      path: `${config.userId}/media`,
      params: {fields: INSTAGRAM_MEDIA_FIELDS.join(','), limit},
    })

    for (let page = 0; page < pages && url; page += 1) {
      const body = await getJson(url)
      const items = Array.isArray(body?.data) ? body.data : []
      for (const item of items) yield item

      const next = body?.paging?.next
      if (!next || items.length === 0) return
      url = next
    }
  }

  return {
    configured: config.configured,
    missing: config.missing ?? [],

    /**
     * Who the token belongs to.
     *
     * The cheapest question that distinguishes the three states an operator
     * actually cares about: not configured, configured but refused, and
     * working. One request, two public fields, and nothing about the account
     * that is not already on its public profile — which is what makes the
     * answer safe to store on a document the Studio reads.
     *
     * A refusal is returned rather than thrown: "the token has expired" is a
     * finding, and the whole point of this call is to report findings.
     *
     * @returns {Promise<{ok: boolean, id?: string, username?: string, reason?: string}>}
     */
    async fetchAccount() {
      if (!config.configured) return {ok: false, reason: 'not_configured'}

      try {
        const body = await getJson(
          buildGraphUrl({config, path: config.userId, params: {fields: 'id,username'}}),
        )
        if (!body?.id) return {ok: false, reason: 'no_account'}
        return {ok: true, id: String(body.id), username: body.username ?? null}
      } catch (error) {
        // The code, never the upstream text: this value is written to a
        // document, and an upstream message is where a URL with a token in it
        // would appear.
        return {ok: false, reason: error?.code === 'instagram_unauthorized' ? 'unauthorized' : 'unavailable'}
      }
    },

    /**
     * Recent media, for the feed sync. Raw objects, so `normalize.mjs` — which
     * the sync already uses — stays the only thing that knows Meta's field
     * names.
     */
    async fetchRecentMedia({limit = pageSize} = {}) {
      if (!config.configured) throw new IngestionError('instagram_not_configured', {stage: STAGE.SOURCE})
      const out = []
      for await (const item of iterateMedia({limit, pages: 1})) out.push(item)
      return out
    },

    /**
     * The post a link points at, or null.
     *
     * Null is not an error: it is the answer "that is not on this account",
     * and the pipeline turns it into a request for a transcript.
     */
    async fetchMediaByPermalink({permalink}) {
      if (!config.configured) throw new IngestionError('instagram_not_configured', {stage: STAGE.SOURCE})

      const wanted = shortcodeOf(permalink)
      if (!wanted) {
        throw new IngestionError('invalid_instagram_url', {stage: STAGE.SOURCE})
      }

      let scanned = 0
      for await (const item of iterateMedia()) {
        scanned += 1
        // Compared by shortcode, so /p/ and /reel/ forms of the same post
        // match, and a tracking parameter on either side changes nothing.
        if (shortcodeOf(item?.permalink) === wanted) {
          logger.info(`instagram: matched after ${scanned} items`)
          return toPipelineMedia(item)
        }
      }

      logger.warn(`instagram: no match in the most recent ${scanned} items`)
      return null
    },
  }
}
