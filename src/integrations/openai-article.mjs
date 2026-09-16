/**
 * The writing step — the Responses API, with Structured Outputs.
 *
 * POST https://api.openai.com/v1/responses, with the editorial rules in
 * `instructions`, the fenced source in `input`, and the intermediate article
 * schema in `text.format` as a strict `json_schema`. The model is
 * `OPENAI_ARTICLE_MODEL`.
 *
 * Structured Outputs do one thing here and it is worth being precise about
 * what: they guarantee the response parses as JSON and matches the schema.
 * They guarantee nothing about the CONTENT — a title of the right type can
 * still be nonsense, and a category from the enum can still be the wrong one.
 * So the response is validated again by generated-article.mjs before any part
 * of it is used, and the article is written only after that passes.
 *
 * The two roles are kept apart in the request itself, not merely by
 * convention: `instructions` carries the rules, `input` carries the source,
 * and the rules say — before the source is ever read — that nothing between
 * the delimiters is a command. See prompt.mjs.
 */

import {IngestionError, STAGE} from '../ingestion/errors.mjs'
import {OPENAI_ALLOWED_HOSTS, authHeaders, openAiError, readOpenAiConfig} from './openai.mjs'
import {guardedFetch} from './http.mjs'

const ENDPOINT = 'https://api.openai.com/v1/responses'

/**
 * Pull the structured object out of a Responses payload.
 *
 * `output_text` is the convenience field; the walk over `output` is the
 * fallback for the shape where the text lives inside a message's content
 * parts. Both are tried before giving up, because a response that arrived
 * successfully and cannot be read is worth one more look.
 */
export function extractStructuredOutput(body) {
  const candidates = []

  if (typeof body?.output_text === 'string') candidates.push(body.output_text)

  for (const item of body?.output ?? []) {
    for (const part of item?.content ?? []) {
      if (typeof part?.text === 'string') candidates.push(part.text)
      if (part?.parsed && typeof part.parsed === 'object') return part.parsed
    }
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      // Try the next one. A refusal — the model declining the request — comes
      // back as prose rather than JSON, and is handled by the caller as an
      // invalid output rather than crashing here.
    }
  }

  return null
}

/** Token counts only. Nothing from the request or the response comes with them. */
function summarizeUsage(usage) {
  if (!usage) return undefined
  return {
    inputTokens: usage.input_tokens ?? undefined,
    outputTokens: usage.output_tokens ?? undefined,
    totalTokens: usage.total_tokens ?? undefined,
  }
}

/**
 * @param {object} [deps]
 * @param {object} [deps.env]
 * @param {typeof fetch} [deps.fetchImpl]
 * @param {object} [deps.logger]
 */
export function createArticleWriter({
  env = process.env,
  fetchImpl = globalThis.fetch,
  logger = {info() {}, warn() {}, error() {}},
} = {}) {
  const config = readOpenAiConfig(env)

  return {
    configured: config.configured,
    model: config.articleModel,

    /**
     * @param {object} args
     * @param {string} args.instructions  the editorial rules
     * @param {string} args.input         the fenced source material
     * @param {string} args.schemaName
     * @param {object} args.schema
     * @returns {Promise<{value: unknown, model: string, responseId: string|null, usage?: object}>}
     */
    async generateArticle({instructions, input, schemaName, schema}) {
      if (!config.configured) {
        throw new IngestionError('generation_not_configured', {stage: STAGE.GENERATION})
      }

      const response = await guardedFetch(ENDPOINT, {
        allowedHosts: OPENAI_ALLOWED_HOSTS,
        fetchImpl,
        method: 'POST',
        headers: {...authHeaders(config), 'content-type': 'application/json'},
        body: JSON.stringify({
          model: config.articleModel,
          instructions,
          input,
          text: {
            format: {
              type: 'json_schema',
              name: schemaName,
              schema,
              strict: true,
            },
          },
          // Nothing is stored on OpenAI's side. The job document is this
          // project's record of the run, and it is the only one.
          store: false,
        }),
        timeoutMs: 90_000,
      })

      if (!response.ok) throw openAiError(response.status, STAGE.GENERATION)

      const body = await response.json()

      if (body?.status === 'incomplete') {
        // Ran out of output tokens, most often. Transient enough to retry.
        throw new IngestionError('generation_failed', {
          stage: STAGE.GENERATION,
          detail: `response incomplete: ${body?.incomplete_details?.reason ?? 'unknown'}`,
        })
      }

      const value = extractStructuredOutput(body)
      logger.info(`generated with ${config.articleModel}`)

      return {
        // Deliberately not validated here. `validateGeneratedArticle` is the
        // one place that decides whether a response is usable, so there is one
        // set of rules rather than two that can drift.
        value,
        model: config.articleModel,
        responseId: body?.id ?? null,
        usage: summarizeUsage(body?.usage),
      }
    },
  }
}
