/**
 * How this project authenticates to Instagram — in one file, for one strategy.
 *
 * ---------------------------------------------------------------------------
 * The strategy, and why only one
 * ---------------------------------------------------------------------------
 * Meta offers two routes to the same media, and they are not interchangeable:
 *
 *   Instagram API with Instagram Login
 *     host  graph.instagram.com
 *     scope instagram_business_basic
 *     needs a professional (Business or Creator) account. No Facebook Page,
 *     no Business portfolio. Token lives 60 days and must be refreshed.
 *
 *   Instagram API with Facebook Login for Business
 *     host  graph.facebook.com
 *     needs a Facebook Page linked to the account, and a Business portfolio.
 *     Allows a System User token, which is longer-lived but still revocable.
 *
 * This project implements the FIRST, and only the first. Two strategies in one
 * codebase means two token lifecycles, two refresh paths and two sets of error
 * shapes, for an account that will only ever use one of them. If the answer
 * changes, replace this module — the client above it asks for a host and a
 * token and does not know which route produced them.
 *
 * The old `business_*` scopes are deprecated and are deliberately not
 * referenced anywhere: `instagram_business_basic` is the current name for the
 * read access this needs.
 *
 * ---------------------------------------------------------------------------
 * What is NOT here
 * ---------------------------------------------------------------------------
 * No OAuth flow. The token is obtained once, by a human, through Meta's own
 * screens, and stored as a secret. Building a callback endpoint to refresh a
 * token for a single account would be more moving parts than the thing it
 * automates — a calendar reminder and one command is the honest design at this
 * size. `describeToken` exists so that command has something to check.
 */

/** The scope this integration needs. Named so a review can see it is the current one. */
export const REQUIRED_SCOPE = 'instagram_business_basic'

/** Hosts the Instagram integration may talk to. */
export const GRAPH_HOST = 'graph.instagram.com'

/**
 * Where Instagram serves media from.
 *
 * These are the only hosts a downloaded file may come from, and a URL is only
 * ever taken from an API response — never from anything a person typed.
 */
export const MEDIA_HOSTS = Object.freeze(['cdninstagram.com', 'fbcdn.net'])

/** Default version. Overridable, because Meta retires versions on a schedule. */
export const DEFAULT_API_VERSION = 'v23.0'

export class InstagramNotConfiguredError extends Error {
  constructor(missing) {
    super(
      `Instagram is not configured: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set`,
    )
    this.name = 'InstagramNotConfiguredError'
    this.missing = missing
  }
}

/**
 * Read the credentials from the environment.
 *
 * Returns `{configured: false, missing}` rather than throwing, so a caller can
 * tell "not set up yet" — an expected state in this project today — apart from
 * "set up and broken".
 */
export function readInstagramConfig(env = process.env) {
  const accessToken = env.IG_ACCESS_TOKEN
  const userId = env.IG_USER_ID
  const apiVersion = env.IG_API_VERSION || DEFAULT_API_VERSION

  const missing = []
  if (!accessToken) missing.push('IG_ACCESS_TOKEN')
  if (!userId) missing.push('IG_USER_ID')

  if (missing.length > 0) return {configured: false, missing}

  return {
    configured: true,
    accessToken,
    userId,
    apiVersion,
    host: GRAPH_HOST,
    scope: REQUIRED_SCOPE,
  }
}

/** As above, but insists. Used where a missing token is a genuine error. */
export function requireInstagramConfig(env = process.env) {
  const config = readInstagramConfig(env)
  if (!config.configured) throw new InstagramNotConfiguredError(config.missing)
  return config
}

/**
 * A description of the token safe to print.
 *
 * Length and last four characters: enough to tell "the wrong value is set"
 * from "no value is set", and not enough to use.
 */
export function describeToken(token) {
  if (typeof token !== 'string' || token === '') return 'not set'
  return 'set'
}

/**
 * Build an API URL.
 *
 * The token goes in the query string because that is where Meta's API takes
 * it. That is also why `redactUrl` exists and why no request URL is ever
 * logged whole.
 */
export function buildGraphUrl({config, path, params = {}}) {
  const url = new URL(`https://${config.host}/${config.apiVersion}/${path.replace(/^\//, '')}`)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
  }
  url.searchParams.set('access_token', config.accessToken)
  return url.toString()
}
