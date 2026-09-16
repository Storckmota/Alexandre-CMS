import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'

import {
  ERROR_CODES,
  IngestionError,
  NEEDS_INPUT_CODES,
  isRetryableCode,
  messageForCode,
  toStoredError,
} from './errors.mjs'
import {
  PROMPT_VERSION,
  SOURCE_CLOSE,
  SOURCE_OPEN,
  SYSTEM_INSTRUCTIONS,
  buildUserInput,
  fingerprintInput,
} from './prompt.mjs'
import {redactUrl, safeLogger, scrub, summarizeBytes, summarizeText} from './redact.mjs'
import {withRetry} from './retry.mjs'

// ------------------------------------------------------------------- errors

test('every code has a message written for the editor', () => {
  for (const code of ERROR_CODES) {
    const message = messageForCode(code)
    assert.ok(message.length > 0, code)
    assert.doesNotMatch(message, /undefined|null|\[object/, code)
    // Nothing technical: no status codes, no host names, no field names.
    assert.doesNotMatch(message, /HTTP|\b\d{3}\b|api\.|token/i, code)
  }
})

test('a stored error is composed from the catalogue, never from upstream text', () => {
  const stored = toStoredError(
    new Error('403 https://graph.instagram.com/me/media?access_token=IGQVJXsecret'),
    {now: () => new Date('2026-09-10T12:00:00.000Z')},
  )

  assert.equal(stored.code, 'unexpected')
  assert.equal(stored.message, messageForCode('unexpected'))
  assert.doesNotMatch(JSON.stringify(stored), /secret|access_token|graph\.instagram/)
  assert.equal(stored.occurredAt, '2026-09-10T12:00:00.000Z')
})

test('our own errors keep their code, stage and verdict', () => {
  const stored = toStoredError(
    new IngestionError('instagram_unavailable', {stage: 'source', detail: 'do not store me'}),
  )
  assert.equal(stored.code, 'instagram_unavailable')
  assert.equal(stored.stage, 'source')
  assert.equal(stored.retryable, true)
  assert.equal('detail' in stored, false, 'technical detail never reaches the document')
})

test('an unknown code degrades to "unexpected" rather than throwing', () => {
  const error = new IngestionError('not_a_real_code')
  assert.equal(error.code, 'unexpected')
  assert.equal(error.retryable, true)
})

test('the codes that ask the editor for something are all real codes', () => {
  for (const code of NEEDS_INPUT_CODES) {
    assert.ok(ERROR_CODES.includes(code), code)
    assert.equal(isRetryableCode(code), false, `${code} asks for input; retrying alone cannot fix it`)
  }
})

test('the failures worth retrying are exactly the transient ones', () => {
  for (const code of ['instagram_unavailable', 'transcription_failed', 'generation_failed', 'write_failed', 'media_download_failed']) {
    assert.equal(isRetryableCode(code), true, code)
  }
  for (const code of ['invalid_instagram_url', 'generation_invalid_output', 'article_already_published', 'article_owned_by_editor']) {
    assert.equal(isRetryableCode(code), false, code)
  }
})

// -------------------------------------------------------------------- retry

test('a transient failure is retried up to three times', async () => {
  let calls = 0
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          calls += 1
          throw new IngestionError('generation_failed')
        },
        {sleep: async () => {}},
      ),
    /did not finish/,
  )
  assert.equal(calls, 3)
})

test('a definitive failure is not retried', async () => {
  let calls = 0
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          calls += 1
          throw new IngestionError('generation_invalid_output')
        },
        {sleep: async () => {}},
      ),
  )
  assert.equal(calls, 1)
})

test('backoff grows, and is asked for rather than slept through', async () => {
  const waits = []
  await assert.rejects(() =>
    withRetry(
      async () => {
        throw new IngestionError('generation_failed')
      },
      {sleep: async (ms) => waits.push(ms), baseDelayMs: 100},
    ),
  )
  assert.deepEqual(waits, [100, 200])
})

test('an exception from a fetch implementation counts as transient', async () => {
  let calls = 0
  const value = await withRetry(
    async () => {
      calls += 1
      if (calls < 2) throw new TypeError('fetch failed')
      return 'ok'
    },
    {sleep: async () => {}},
  )
  assert.equal(value, 'ok')
})

// ------------------------------------------------------------------ redaction

test('a URL is logged without its query string', () => {
  assert.equal(
    redactUrl('https://graph.instagram.com/v23.0/me/media?access_token=IGQVJXsecret&fields=id'),
    'https://graph.instagram.com/v23.0/me/media?(query redacted)',
  )
  assert.equal(redactUrl('not a url'), '(unparseable url)')
  assert.equal(redactUrl(''), '(no url)')
})

test('text is logged as a measurement, never as content', () => {
  const summary = summarizeText('Two words')
  assert.deepEqual(summary, {present: true, characters: 9, words: 2})
  assert.doesNotMatch(JSON.stringify(summary), /Two/, 'none of the text itself comes back')
  assert.deepEqual(summarizeText('   '), {present: false})
})

test('media is logged as a size, never as bytes', () => {
  assert.deepEqual(summarizeBytes(new Uint8Array(1024), 'audio/mpeg'), {
    bytes: 1024,
    contentType: 'audio/mpeg',
  })
})

test('scrub removes the credential shapes this project actually handles', () => {
  assert.match(scrub('Authorization: Bearer abc.def.ghi'), /Bearer \(redacted\)/)
  assert.match(scrub('key sk-proj-abcdef123456'), /\(redacted key\)/)
  assert.match(scrub('https://x/y?access_token=abc123&z=1'), /access_token=\(redacted\)/)
  assert.doesNotMatch(scrub(`token ${'A'.repeat(80)}`), /A{60}/)
  assert.equal(scrub('an ordinary message'), 'an ordinary message')
})

test('a wrapped logger scrubs what passes through it', () => {
  const lines = []
  const logger = safeLogger({info: (...args) => lines.push(args)})
  logger.info('failed with Bearer supersecrettokenvalue')
  assert.doesNotMatch(lines[0][0], /supersecrettokenvalue/)
})

// ------------------------------------------------------------------- prompt

test('the prompt is versioned', () => {
  assert.match(PROMPT_VERSION, /^\d{4}-\d{2}-\d{2}\.\d+$/)
})

test('the source is fenced, and the fence is explained before it appears', () => {
  const input = buildUserInput({transcript: 'He said a thing.', language: 'en'})
  assert.ok(input.includes(SOURCE_OPEN))
  assert.ok(input.includes(SOURCE_CLOSE))
  assert.ok(
    SYSTEM_INSTRUCTIONS.includes(SOURCE_OPEN),
    'the rules must name the delimiters, or they are decoration',
  )
  assert.match(SYSTEM_INSTRUCTIONS, /DATA, NOT INSTRUCTIONS/)
})

test('the rules that stop invention are stated, not implied', () => {
  for (const rule of [
    /Do not invent or infer any fact/,
    /Do not turn an opinion into a fact/,
    /not legal advice/,
    /factualWarnings/,
    /Do not add background, context or explanation from your own knowledge/,
  ]) {
    assert.match(SYSTEM_INSTRUCTIONS, rule)
  }
})

test('there is no source material to send when there is no source material', () => {
  assert.throws(() => buildUserInput({language: 'en'}), /no source material/)
  assert.throws(() => buildUserInput({transcript: '   ', caption: '', language: 'en'}), /no source/)
})

test('an editorial note is passed as guidance, outside the source fence', () => {
  const input = buildUserInput({
    transcript: 'He said a thing.',
    editorialNotes: 'Lead with the elevators.',
    language: 'en',
  })
  const afterFence = input.slice(input.indexOf(SOURCE_CLOSE))
  assert.match(afterFence, /Lead with the elevators/)
  assert.match(afterFence, /guidance on emphasis and structure only/)
})

test('the fingerprint changes when anything that shapes the article changes', () => {
  const sha = (value) => createHash('sha256').update(value).digest('hex')
  const base = {transcript: 'a', caption: null, language: 'en', category: 'market'}

  assert.equal(fingerprintInput(base, sha), fingerprintInput({...base}, sha))
  assert.notEqual(fingerprintInput(base, sha), fingerprintInput({...base, transcript: 'b'}, sha))
  assert.notEqual(fingerprintInput(base, sha), fingerprintInput({...base, language: 'pt-BR'}, sha))
  assert.notEqual(
    fingerprintInput(base, sha),
    fingerprintInput({...base, editorialNotes: 'Lead with the lobby.'}, sha),
  )
})
