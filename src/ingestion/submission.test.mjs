import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MEDIA_FILE_TYPE,
  MEDIA_IMAGE_TYPE,
  SOURCE_TYPE,
  audioOrVideoMembers,
  buildIngestionDocument,
  idempotencyKeyFor,
  imageMembers,
  validateSubmission,
} from './submission.mjs'
import {STATUS} from './states.mjs'

const RANDOM = '9f2c4a6e1b3d4f50'

function transcriptSubmission(overrides = {}) {
  return {
    sourceType: SOURCE_TYPE.TRANSCRIPT,
    instagramUrl: 'https://www.instagram.com/reel/Dal4KnxRo1k/',
    suppliedTranscript:
      'So the thing nobody says about the condo market here is that the maintenance is the product.',
    requestedCategory: 'market',
    ...overrides,
  }
}

function instagramSubmission(overrides = {}) {
  return {
    sourceType: SOURCE_TYPE.INSTAGRAM,
    instagramUrl: 'https://www.instagram.com/reel/Dal4KnxRo1k/?igsh=x',
    ...overrides,
  }
}

function mediaFile(overrides = {}) {
  return {_type: MEDIA_FILE_TYPE, _key: 'a', asset: {_ref: 'file-abc123-mp3'}, ...overrides}
}

// --------------------------------------------------------------- validation

test('a transcript submission is accepted', () => {
  assert.deepEqual(validateSubmission(transcriptSubmission()), {ok: true, errors: []})
})

test('the transcript path accepts media instead of text', () => {
  const result = validateSubmission(
    transcriptSubmission({suppliedTranscript: '', sourceMedia: [mediaFile()]}),
  )
  assert.ok(result.ok, JSON.stringify(result.errors))
})

test('the transcript path refuses a submission with neither text nor audio', () => {
  const result = validateSubmission(transcriptSubmission({suppliedTranscript: ''}))
  assert.equal(result.ok, false)
  assert.equal(result.errors[0].field, 'suppliedTranscript')
  assert.match(result.errors[0].message, /transcript|audio|video/i)
})

test('an attached still image is not something to transcribe', () => {
  const result = validateSubmission(
    transcriptSubmission({
      suppliedTranscript: '',
      sourceMedia: [{_type: MEDIA_IMAGE_TYPE, _key: 'b', asset: {_ref: 'image-abc-800x600-jpg'}}],
    }),
  )
  assert.equal(result.ok, false, 'a photograph carries no speech')
})

test('an empty file member does not count as attached media', () => {
  const result = validateSubmission(
    transcriptSubmission({suppliedTranscript: '', sourceMedia: [{_type: MEDIA_FILE_TYPE, _key: 'c'}]}),
  )
  assert.equal(result.ok, false, 'a member whose upload never completed is not a source')
})

test('a transcript too short to be a source is refused', () => {
  const result = validateSubmission(transcriptSubmission({suppliedTranscript: 'Miami is busy.'}))
  assert.equal(result.ok, false)
  assert.equal(result.errors[0].field, 'suppliedTranscript')
})

test('the Instagram path requires a link, and requires it to be Instagram', () => {
  assert.ok(validateSubmission(instagramSubmission()).ok)

  const missing = validateSubmission(instagramSubmission({instagramUrl: ''}))
  assert.equal(missing.ok, false)
  assert.equal(missing.errors[0].field, 'instagramUrl')

  const foreign = validateSubmission(
    instagramSubmission({instagramUrl: 'https://evil.example/reel/Dal4KnxRo1k/'}),
  )
  assert.equal(foreign.ok, false)
  assert.match(foreign.errors[0].message, /instagram\.com/)

  const profile = validateSubmission(
    instagramSubmission({instagramUrl: 'https://www.instagram.com/iamalexander.r/'}),
  )
  assert.equal(profile.ok, false)
})

test('an Instagram submission needs no transcript', () => {
  assert.ok(validateSubmission(instagramSubmission({suppliedTranscript: ''})).ok)
})

test('a missing or unknown source type is refused', () => {
  assert.equal(validateSubmission({}).ok, false)
  assert.equal(validateSubmission({sourceType: 'tiktok'}).ok, false)
})

test('a category outside the article taxonomy is refused', () => {
  const result = validateSubmission(transcriptSubmission({requestedCategory: 'lifestyle'}))
  assert.equal(result.ok, false)
  assert.equal(result.errors[0].field, 'requestedCategory')
})

test('a language that is not a language code is refused', () => {
  assert.equal(validateSubmission(transcriptSubmission({outputLanguage: 'English'})).ok, false)
  assert.ok(validateSubmission(transcriptSubmission({outputLanguage: 'pt-BR'})).ok)
})

test('every problem is reported at once, not one at a time', () => {
  const result = validateSubmission({
    sourceType: SOURCE_TYPE.INSTAGRAM,
    instagramUrl: 'nonsense',
    requestedCategory: 'lifestyle',
    outputLanguage: 'English',
  })
  assert.equal(result.ok, false)
  assert.deepEqual(
    result.errors.map((error) => error.field).sort(),
    ['instagramUrl', 'outputLanguage', 'requestedCategory'],
  )
})

test('an editor cannot smuggle a machine field into a submission', () => {
  for (const field of ['status', 'articleRef', 'attempts', 'idempotencyKey', 'generation']) {
    assert.throws(
      () => validateSubmission(transcriptSubmission({[field]: 'anything'})),
      /machine-owned/,
      field,
    )
  }
})

// ---------------------------------------------------------------- documents

test('a submission becomes a queued job with a derived id', () => {
  const document = buildIngestionDocument(transcriptSubmission(), {random: RANDOM})
  assert.equal(document._type, 'articleIngestion')
  assert.equal(document._id, 'ingestion.ig-Dal4KnxRo1k')
  assert.equal(document.status, STATUS.QUEUED)
  assert.equal(document.idempotencyKey, 'ig-Dal4KnxRo1k')
  assert.equal(document.attempts, 0)
})

test('a double-click lands on one document, because both clicks carry one key', () => {
  const first = buildIngestionDocument(transcriptSubmission(), {random: RANDOM})
  const second = buildIngestionDocument(transcriptSubmission(), {random: RANDOM})
  assert.equal(first._id, second._id)
})

test('two separate submissions for the same Instagram source are one job', () => {
  const first = buildIngestionDocument(transcriptSubmission(), {random: RANDOM})
  const second = buildIngestionDocument(transcriptSubmission(), {random: 'aaaabbbbccccdddd'})
  assert.equal(first._id, second._id)
})

test('the same Instagram link is always the same job, whatever shape it was pasted in', () => {
  const a = buildIngestionDocument(instagramSubmission(), {random: RANDOM})
  const b = buildIngestionDocument(
    instagramSubmission({instagramUrl: 'https://instagram.com/p/Dal4KnxRo1k'}),
    {random: 'totallydifferent'},
  )
  assert.equal(a._id, b._id)
  assert.equal(a._id, 'ingestion.ig-Dal4KnxRo1k')
})

test('an Instagram job stores the canonical link, not the pasted one', () => {
  const document = buildIngestionDocument(instagramSubmission(), {random: RANDOM})
  assert.equal(document.instagramUrl, 'https://www.instagram.com/reel/Dal4KnxRo1k/')
  assert.equal(document.normalizedPermalink, 'https://www.instagram.com/reel/Dal4KnxRo1k/')
  assert.doesNotMatch(JSON.stringify(document), /igsh/)
})

test('defaults are applied for language and category', () => {
  const document = buildIngestionDocument(
    {sourceType: SOURCE_TYPE.INSTAGRAM, instagramUrl: 'https://www.instagram.com/p/ABC12345/'},
    {random: RANDOM},
  )
  assert.equal(document.outputLanguage, 'en')
  assert.equal(document.requestedCategory, 'market')
})

test('nothing beyond the editor’s own fields reaches the document', () => {
  const document = buildIngestionDocument(
    {...transcriptSubmission(), _id: 'attacker-chosen', somethingElse: true},
    {random: RANDOM},
  )
  assert.equal(document._id, 'ingestion.ig-Dal4KnxRo1k')
  assert.equal(document.somethingElse, undefined)
})

test('an invalid submission never becomes a document', () => {
  assert.throws(
    () => buildIngestionDocument(transcriptSubmission({suppliedTranscript: ''}), {random: RANDOM}),
    (error) => {
      assert.equal(error.name, 'InvalidSubmissionError')
      assert.equal(error.errors.length, 1)
      return true
    },
  )
})

test('idempotencyKeyFor is the same function the document builder uses', () => {
  assert.equal(
    idempotencyKeyFor(instagramSubmission()),
    buildIngestionDocument(instagramSubmission(), {random: RANDOM}).idempotencyKey,
  )
})

test('media helpers separate what can be transcribed from what cannot', () => {
  const media = [
    mediaFile(),
    {_type: MEDIA_IMAGE_TYPE, _key: 'b', asset: {_ref: 'image-abc-800x600-jpg'}},
    {_type: MEDIA_FILE_TYPE, _key: 'c'},
  ]
  assert.equal(audioOrVideoMembers(media).length, 1)
  assert.equal(imageMembers(media).length, 1)
  assert.deepEqual(audioOrVideoMembers(undefined), [])
})
