/**
 * Publish -> rebuild.
 *
 * The site is statically generated at build time, so an article only appears
 * once a build has run. This is the piece that starts one, and the whole of
 * its judgement is in `shouldTriggerDeploy`: it fires on published articles
 * and on nothing else.
 *
 * ---------------------------------------------------------------------------
 * What automatic publication means here
 * ---------------------------------------------------------------------------
 * A published article may come from a human Publish action or from the
 * server-only ingestion policy after every editorial gate passes. This module
 * deliberately does not care which path produced it: it accepts published
 * article events and refuses drafts. The Function wraps it with a deterministic
 * revision receipt so duplicate delivery cannot call the hook twice.
 *
 * ---------------------------------------------------------------------------
 * Why every draft change must be ignored
 * ---------------------------------------------------------------------------
 * An editor working on an article saves it every few seconds. Deploying on
 * each of those would spend a build a minute, and — worse — would make the
 * deploy queue useless as a signal, because nobody would be able to tell a
 * real publish from the noise.
 */

/** Documents whose publication changes what the site shows. */
const DEPLOYING_TYPES = Object.freeze(['article'])

/**
 * Should this change start a build?
 *
 * Two conditions, both necessary:
 *
 *   the document is an article — a socialPost or a job changes nothing that
 *   the static build reads
 *
 *   the id is a published id — `drafts.` prefixed documents are work in
 *   progress and are never read by the site
 *
 * Deletion counts: an unpublished article must stop being served, and that
 * also needs a build.
 *
 * @param {{_id?: string, _type?: string, documentId?: string}} event
 */
export function shouldTriggerDeploy(event) {
  const id = event?._id ?? event?.documentId
  const type = event?._type

  if (typeof id !== 'string' || id === '') return false
  if (!DEPLOYING_TYPES.includes(type)) return false
  if (/^(drafts|versions)\./.test(id)) return false

  return true
}

/** Why a build was skipped, for a log line that explains itself. */
export function explainSkip(event) {
  const id = event?._id ?? event?.documentId
  if (typeof id !== 'string' || id === '') return 'the event carried no document id'
  if (!DEPLOYING_TYPES.includes(event?._type)) return `${event?._type} does not appear on the site`
  if (id.startsWith('drafts.')) return 'a draft was saved; the site only shows published articles'
  return 'no reason'
}

/** Vercel's deploy hooks live here. The host is checked, not assumed. */
export const DEPLOY_HOOK_HOSTS = Object.freeze(['api.vercel.com', 'vercel.com'])

export class DeployHookError extends Error {
  constructor(message, {status} = {}) {
    super(message)
    this.name = 'DeployHookError'
    this.status = status
  }
}

/** Safe configuration check for diagnostics; it never calls or reveals the URL. */
export function isValidDeployHookUrl(hookUrl) {
  if (typeof hookUrl !== 'string' || hookUrl.trim() === '') return false
  try {
    const url = new URL(hookUrl)
    return url.protocol === 'https:' && DEPLOY_HOOK_HOSTS.includes(url.hostname)
  } catch {
    return false
  }
}

/**
 * Start a build.
 *
 * The hook URL is a secret — anyone holding it can start a production build —
 * so it is never logged, and a failure reports the status code and nothing
 * else. The URL is not composed from anything remote, but it is still checked
 * against a host list, because a misconfigured secret pointing somewhere else
 * would otherwise post to it silently.
 *
 * @param {object} args
 * @param {string} [args.hookUrl]  absent while the hook is not configured
 * @param {string} [args.reason]   shown in Vercel's deployment list
 * @param {typeof fetch} [args.fetchImpl]
 * @param {object} [args.logger]
 */
export async function triggerDeploy({
  hookUrl,
  reason = 'content published',
  fetchImpl = globalThis.fetch,
  logger = {info() {}, warn() {}, error() {}},
}) {
  if (!hookUrl) {
    // Not an error. The hook is genuinely not configured yet, and a job that
    // fails because a deploy could not be started would be misleading: the
    // content is published either way.
    logger.warn('VERCEL_DEPLOY_HOOK is not set; the site was not rebuilt')
    return {triggered: false, reason: 'not-configured'}
  }

  let url
  try {
    url = new URL(hookUrl)
  } catch {
    throw new DeployHookError('VERCEL_DEPLOY_HOOK is not a URL')
  }

  if (!isValidDeployHookUrl(url.toString())) {
    throw new DeployHookError(`VERCEL_DEPLOY_HOOK points at ${url.hostname}, which is not Vercel`)
  }

  const response = await fetchImpl(url.toString(), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({reason}),
  })

  if (!response.ok) {
    // The status, never the URL and never the body.
    throw new DeployHookError('the deploy hook refused the request', {status: response.status})
  }

  logger.info(`site rebuild requested (${reason})`)
  return {triggered: true}
}
