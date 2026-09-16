import assert from 'node:assert/strict'
import test from 'node:test'

import {ARTICLE_JSON_SCHEMA, ARTICLE_SCHEMA_NAME} from '../ingestion/generated-article.mjs'
import {SYSTEM_INSTRUCTIONS, buildUserInput} from '../ingestion/prompt.mjs'
import {MAX_TRANSCRIBE_BYTES, baseMimeType, isAudible, isImage} from './media-fetch.mjs'
import {
  DEFAULT_ARTICLE_MODEL,
  DEFAULT_TRANSCRIBE_MODEL,
  describeKey,
  readOpenAiConfig,
} from './openai.mjs'
import {createArticleWriter, extractStructuredOutput} from './openai-article.mjs'
import {createTranscriber} from './openai-transcribe.mjs'

const ENV = {OPENAI_API_KEY: 'sk-test-0123456789abcdef'}

/** Records the request and returns a canned response. */
function recordingFetch(body, {status = 200} = {}) {
  const calls = []
  const impl = async (url, options) => {
    calls.push({url, options})
    return new Response(JSON.stringify(body), {
      status,
      headers: {'content-type': 'application/json'},
    })
  }
  impl.calls = calls
  return impl
}

// ------------------------------------------------------------ configuration

test('both models are configurable, with documented defaults', () => {
  const defaults = readOpenAiConfig(ENV)
  assert.equal(defaults.transcribeModel, DEFAULT_TRANSCRIBE_MODEL)
  assert.equal(defaults.articleModel, DEFAULT_ARTICLE_MODEL)

  const overridden = readOpenAiConfig({
    ...ENV,
    OPENAI_TRANSCRIBE_MODEL: 'gpt-transcribe-mini',
    OPENAI_ARTICLE_MODEL: 'gpt-6-astra',
  })
  assert.equal(overridden.transcribeModel, 'gpt-transcribe-mini')
  assert.equal(overridden.articleModel, 'gpt-6-astra')
})

test('a missing key is reported rather than thrown', () => {
  assert.deepEqual(readOpenAiConfig({}), {configured: false, missing: ['OPENAI_API_KEY']})
})

test('a key is described without being disclosed', () => {
  assert.equal(describeKey(ENV.OPENAI_API_KEY), 'set')
  assert.doesNotMatch(describeKey(ENV.OPENAI_API_KEY), /sk-test-0123/)
})

// ------------------------------------------------------------- transcription

test('the transcription request is a multipart POST to the documented endpoint', async () => {
  const impl = recordingFetch({text: 'He said a thing.'})
  const transcriber = createTranscriber({env: ENV, fetchImpl: impl})

  const result = await transcriber.transcribeMedia({
    bytes: new Uint8Array([1, 2, 3]),
    contentType: 'audio/mpeg',
    filename: 'source.mp3',
    language: 'pt-BR',
  })

  const {url, options} = impl.calls[0]
  assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions')
  assert.equal(options.method, 'POST')
  assert.ok(options.body instanceof FormData)
  assert.equal(options.body.get('model'), DEFAULT_TRANSCRIBE_MODEL)
  assert.equal(options.body.get('language'), 'pt', 'a language, not a locale')
  assert.equal(options.headers.authorization, `Bearer ${ENV.OPENAI_API_KEY}`)
  assert.equal(result.text, 'He said a thing.')
})

test('a file that cannot carry speech is refused before it is sent', async () => {
  const impl = recordingFetch({})
  const transcriber = createTranscriber({env: ENV, fetchImpl: impl})

  await assert.rejects(
    () =>
      transcriber.transcribeMedia({
        bytes: new Uint8Array([1]),
        contentType: 'application/pdf',
        filename: 'x.pdf',
      }),
    (error) => error.code === 'media_unsupported',
  )
  assert.equal(impl.calls.length, 0, 'nothing was uploaded')
})

test('a file over the limit is refused before it is sent', async () => {
  const impl = recordingFetch({})
  const transcriber = createTranscriber({env: ENV, fetchImpl: impl})

  await assert.rejects(
    () =>
      transcriber.transcribeMedia({
        bytes: new Uint8Array(MAX_TRANSCRIBE_BYTES + 1),
        contentType: 'audio/mpeg',
        filename: 'long.mp3',
      }),
    (error) => {
      assert.equal(error.code, 'media_too_large')
      assert.match(error.message, /transcript/i, 'the editor is told what to do instead')
      return true
    },
  )
  assert.equal(impl.calls.length, 0)
})

test('silence is reported as silence', async () => {
  const transcriber = createTranscriber({env: ENV, fetchImpl: recordingFetch({text: '   '})})
  await assert.rejects(
    () =>
      transcriber.transcribeMedia({
        bytes: new Uint8Array([1]),
        contentType: 'audio/mpeg',
        filename: 'x.mp3',
      }),
    (error) => error.code === 'transcription_empty',
  )
})

test('an outage is retryable, a rejection is not', async () => {
  for (const [status, code, retryable] of [
    [429, 'transcription_failed', true],
    [503, 'transcription_failed', true],
    [400, 'media_unsupported', false],
  ]) {
    const transcriber = createTranscriber({
      env: ENV,
      fetchImpl: recordingFetch({error: {message: 'sk-leak-me'}}, {status}),
    })
    await assert.rejects(
      () =>
        transcriber.transcribeMedia({
          bytes: new Uint8Array([1]),
          contentType: 'audio/mpeg',
          filename: 'x.mp3',
        }),
      (error) => {
        assert.equal(error.code, code, String(status))
        assert.equal(error.retryable, retryable, String(status))
        assert.doesNotMatch(error.message, /sk-leak-me/)
        return true
      },
    )
  }
})

test('an unconfigured transcriber makes no request', async () => {
  const impl = recordingFetch({})
  const transcriber = createTranscriber({env: {}, fetchImpl: impl})

  assert.equal(transcriber.configured, false)
  await assert.rejects(
    () =>
      transcriber.transcribeMedia({
        bytes: new Uint8Array([1]),
        contentType: 'audio/mpeg',
        filename: 'x.mp3',
      }),
    (error) => error.code === 'transcription_not_configured',
  )
  assert.equal(impl.calls.length, 0)
})

// --------------------------------------------------------------- generation

test('the generation request sends the rules and the source in separate fields', async () => {
  const impl = recordingFetch({
    id: 'resp_1',
    output_text: JSON.stringify({title: 'x'}),
    usage: {input_tokens: 10, output_tokens: 20, total_tokens: 30},
  })
  const writer = createArticleWriter({env: ENV, fetchImpl: impl})

  await writer.generateArticle({
    instructions: SYSTEM_INSTRUCTIONS,
    input: buildUserInput({transcript: 'He said a thing.', language: 'en'}),
    schemaName: ARTICLE_SCHEMA_NAME,
    schema: ARTICLE_JSON_SCHEMA,
  })

  const {url, options} = impl.calls[0]
  const body = JSON.parse(options.body)

  assert.equal(url, 'https://api.openai.com/v1/responses')
  assert.equal(body.model, DEFAULT_ARTICLE_MODEL)
  assert.equal(body.instructions, SYSTEM_INSTRUCTIONS)
  assert.match(body.input, /SOURCE_MATERIAL/)
  // The separation is in the request itself: the source is never part of the
  // instructions, so it is never in the position where a command would be.
  assert.doesNotMatch(body.instructions, /He said a thing/)
})

test('the request asks for a strict structured output', async () => {
  const impl = recordingFetch({id: 'r', output_text: '{}'})
  const writer = createArticleWriter({env: ENV, fetchImpl: impl})

  await writer.generateArticle({
    instructions: 'rules',
    input: 'source',
    schemaName: ARTICLE_SCHEMA_NAME,
    schema: ARTICLE_JSON_SCHEMA,
  })

  const body = JSON.parse(impl.calls[0].options.body)
  assert.deepEqual(body.text.format, {
    type: 'json_schema',
    name: ARTICLE_SCHEMA_NAME,
    schema: ARTICLE_JSON_SCHEMA,
    strict: true,
  })
  assert.equal(body.store, false, 'the job document is this project’s only record of the run')
})

test('usage comes back as counts, and nothing else', async () => {
  const impl = recordingFetch({
    id: 'resp_9',
    output_text: '{"title":"x"}',
    usage: {input_tokens: 900, output_tokens: 700, total_tokens: 1600, input_tokens_details: {x: 1}},
  })
  const writer = createArticleWriter({env: ENV, fetchImpl: impl})
  const result = await writer.generateArticle({instructions: 'r', input: 'i', schemaName: 'n', schema: {}})

  assert.deepEqual(result.usage, {inputTokens: 900, outputTokens: 700, totalTokens: 1600})
  assert.equal(result.responseId, 'resp_9')
  assert.equal(result.model, DEFAULT_ARTICLE_MODEL)
})

test('the structured object is found wherever the API puts it', () => {
  assert.deepEqual(extractStructuredOutput({output_text: '{"a":1}'}), {a: 1})
  assert.deepEqual(
    extractStructuredOutput({output: [{content: [{text: '{"a":2}'}]}]}),
    {a: 2},
  )
  assert.deepEqual(extractStructuredOutput({output: [{content: [{parsed: {a: 3}}]}]}), {a: 3})
})

test('a response that is not JSON becomes null, for the validator to refuse', () => {
  // A model refusal arrives as prose. It must not crash the adapter — it must
  // reach validateGeneratedArticle, which is the single place that decides.
  assert.equal(extractStructuredOutput({output_text: 'I cannot help with that.'}), null)
  assert.equal(extractStructuredOutput({}), null)
})

test('a truncated response is treated as a transient failure', async () => {
  const writer = createArticleWriter({
    env: ENV,
    fetchImpl: recordingFetch({status: 'incomplete', incomplete_details: {reason: 'max_output_tokens'}}),
  })

  await assert.rejects(
    () => writer.generateArticle({instructions: 'r', input: 'i', schemaName: 'n', schema: {}}),
    (error) => {
      assert.equal(error.code, 'generation_failed')
      assert.equal(error.retryable, true)
      return true
    },
  )
})

test('an unconfigured writer makes no request', async () => {
  const impl = recordingFetch({})
  const writer = createArticleWriter({env: {}, fetchImpl: impl})

  await assert.rejects(
    () => writer.generateArticle({instructions: 'r', input: 'i', schemaName: 'n', schema: {}}),
    (error) => error.code === 'generation_not_configured',
  )
  assert.equal(impl.calls.length, 0)
})

// ------------------------------------------------------------- MIME helpers

test('MIME types are compared by their base, ignoring parameters', () => {
  assert.equal(baseMimeType('audio/mpeg; charset=utf-8'), 'audio/mpeg')
  assert.ok(isAudible('VIDEO/MP4'))
  assert.ok(isAudible('audio/x-m4a'))
  assert.equal(isAudible('image/jpeg'), false)
  assert.equal(isAudible('application/pdf'), false)
  assert.ok(isImage('image/webp'))
  assert.equal(isImage('video/mp4'), false)
})
