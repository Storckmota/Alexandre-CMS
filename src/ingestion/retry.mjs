/**
 * Retrying the calls that are worth retrying, and nothing else.
 *
 * The distinction is not "did it throw" but "could the same call succeed a
 * moment later". A rate limit, a socket reset and a 503 could. A malformed
 * request, a revoked token and a link that is not ours could not, and retrying
 * those turns a clear failure into a slow one.
 *
 * Sleep is injected so tests do not wait.
 */

import {IngestionError} from './errors.mjs'

export const DEFAULT_ATTEMPTS = 3

/** 400ms, 800ms, 1600ms. Short: a job the editor is watching should fail fast. */
export const DEFAULT_BASE_DELAY_MS = 400

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Run `fn`, retrying while it fails in a way that could pass next time.
 *
 * @param {() => Promise<T>} fn
 * @param {object} [options]
 * @param {number} [options.attempts]
 * @param {number} [options.baseDelayMs]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @param {(error: unknown) => boolean} [options.isRetryable]
 * @param {(attempt: number, error: unknown) => void} [options.onRetry]
 * @template T
 */
export async function withRetry(
  fn,
  {
    attempts = DEFAULT_ATTEMPTS,
    baseDelayMs = DEFAULT_BASE_DELAY_MS,
    sleep = defaultSleep,
    isRetryable = defaultIsRetryable,
    onRetry,
  } = {},
) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      if (attempt === attempts || !isRetryable(error)) throw error
      onRetry?.(attempt, error)
      await sleep(baseDelayMs * 2 ** (attempt - 1))
    }
  }
  throw lastError
}

/**
 * The default verdict.
 *
 * An IngestionError already carries one, decided by its code. Anything else is
 * an exception from a fetch implementation — a reset connection, a DNS blip —
 * which is exactly the transient class, so it is retried.
 */
export function defaultIsRetryable(error) {
  if (error instanceof IngestionError) return error.retryable
  return true
}
