/**
 * The two OpenAI calls this project makes, and nothing else.
 *
 * Written against `fetch` rather than the SDK, deliberately. Two endpoints,
 * one of them multipart, is not enough surface to justify a dependency the
 * Studio bundle would also have to be kept away from — and an injected `fetch`
 * is the same testing seam the rest of this project already uses.
 *
 * Both models are configurable. A model id is a fact about today, and pinning
 * one in code means a deploy to change it.
 *
 *   OPENAI_TRANSCRIBE_MODEL   default gpt-transcribe
 *   OPENAI_ARTICLE_MODEL      default gpt-5.1
 *
 * The key is server-only. It is read from the environment here, never passed
 * in from anywhere a browser can reach, and never logged: `describeKey` exists
 * so the worker can report that it is set without printing it.
 */

import {IngestionError, STAGE} from '../ingestion/errors.mjs'

export const OPENAI_HOST = 'api.openai.com'
export const OPENAI_ALLOWED_HOSTS = Object.freeze([OPENAI_HOST])

export const DEFAULT_TRANSCRIBE_MODEL = 'gpt-transcribe'
export const DEFAULT_ARTICLE_MODEL = 'gpt-5.1'

export function readOpenAiConfig(env = process.env) {
  const apiKey = env.OPENAI_API_KEY
  if (!apiKey) return {configured: false, missing: ['OPENAI_API_KEY']}

  return {
    configured: true,
    apiKey,
    transcribeModel: env.OPENAI_TRANSCRIBE_MODEL || DEFAULT_TRANSCRIBE_MODEL,
    articleModel: env.OPENAI_ARTICLE_MODEL || DEFAULT_ARTICLE_MODEL,
  }
}

/** Safe to print: enough to spot the wrong value, not enough to use. */
export function describeKey(key) {
  if (typeof key !== 'string' || key === '') return 'not set'
  return 'set'
}

/**
 * A failed OpenAI call -> one of our codes.
 *
 * The response body is never carried through. A 400 from this API quotes the
 * request back, and the request contains the transcript.
 */
export function openAiError(status, stage) {
  const transient = status === 429 || status >= 500
  const code =
    stage === STAGE.TRANSCRIPTION
      ? transient
        ? 'transcription_failed'
        : 'media_unsupported'
      : transient
        ? 'generation_failed'
        : 'generation_refused'
  return new IngestionError(code, {stage, detail: `openai responded ${status}`})
}

export function authHeaders(config) {
  return {authorization: `Bearer ${config.apiKey}`}
}
