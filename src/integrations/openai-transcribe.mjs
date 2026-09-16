/**
 * Audio or video -> text, through OpenAI's transcription endpoint.
 *
 * POST https://api.openai.com/v1/audio/transcriptions, multipart, with the
 * model from `OPENAI_TRANSCRIBE_MODEL` (default `gpt-transcribe`).
 *
 * Three things about this call are worth writing down:
 *
 *   - The file is checked before it is sent. Size and MIME type are validated
 *     by media-fetch.mjs on the way in, so a file that cannot work fails as a
 *     sentence to the editor rather than as a rejected upload.
 *   - Nothing about the audio or the resulting text is logged. The caller gets
 *     a measurement (see redact.mjs); the words go to the job document, where
 *     they belong, and nowhere else.
 *   - A language hint is passed when the editor set one. It improves accuracy
 *     on accented English, which is the common case here, and it is a hint
 *     about the AUDIO — the article's language is a separate decision made in
 *     the prompt.
 */

import {IngestionError, STAGE} from '../ingestion/errors.mjs'
import {isAudible, MAX_TRANSCRIBE_BYTES} from './media-fetch.mjs'
import {OPENAI_ALLOWED_HOSTS, authHeaders, openAiError, readOpenAiConfig} from './openai.mjs'
import {guardedFetch} from './http.mjs'

const ENDPOINT = 'https://api.openai.com/v1/audio/transcriptions'

/**
 * @param {object} [deps]
 * @param {object} [deps.env]
 * @param {typeof fetch} [deps.fetchImpl]
 * @param {object} [deps.logger]
 */
export function createTranscriber({
  env = process.env,
  fetchImpl = globalThis.fetch,
  logger = {info() {}, warn() {}, error() {}},
} = {}) {
  const config = readOpenAiConfig(env)

  return {
    configured: config.configured,
    model: config.transcribeModel,

    /**
     * @param {object} args
     * @param {Uint8Array} args.bytes
     * @param {string} args.contentType
     * @param {string} args.filename
     * @param {string} [args.language]  BCP-47-ish hint about the audio
     * @returns {Promise<{text: string, model: string}>}
     */
    async transcribeMedia({bytes, contentType, filename, language}) {
      if (!config.configured) {
        throw new IngestionError('transcription_not_configured', {stage: STAGE.TRANSCRIPTION})
      }

      if (!isAudible(contentType)) {
        throw new IngestionError('media_unsupported', {
          stage: STAGE.TRANSCRIPTION,
          detail: `refusing to transcribe ${contentType}`,
        })
      }

      if (bytes.byteLength > MAX_TRANSCRIBE_BYTES) {
        throw new IngestionError('media_too_large', {
          stage: STAGE.TRANSCRIPTION,
          detail: `${bytes.byteLength} bytes exceeds ${MAX_TRANSCRIBE_BYTES}`,
        })
      }

      const form = new FormData()
      form.append('file', new Blob([bytes], {type: contentType}), filename)
      form.append('model', config.transcribeModel)
      form.append('response_format', 'json')
      // Only the primary subtag: the endpoint takes a language, not a locale.
      if (language) form.append('language', String(language).split('-')[0])

      const response = await guardedFetch(ENDPOINT, {
        allowedHosts: OPENAI_ALLOWED_HOSTS,
        fetchImpl,
        method: 'POST',
        // No content-type header: FormData sets it, with the boundary.
        headers: authHeaders(config),
        body: form,
        timeoutMs: 90_000,
      })

      if (!response.ok) throw openAiError(response.status, STAGE.TRANSCRIPTION)

      const body = await response.json()
      const text = typeof body?.text === 'string' ? body.text.trim() : ''

      if (text === '') throw new IngestionError('transcription_empty', {stage: STAGE.TRANSCRIPTION})

      logger.info(`transcribed ${bytes.byteLength} bytes into ${text.length} characters`)
      return {text, model: config.transcribeModel}
    },
  }
}
