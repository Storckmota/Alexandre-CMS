/**
 * Turning what the editor filled in into a job document — and refusing to,
 * when it would produce a job that cannot run.
 *
 * This module is pure, and that is the point of it existing separately from
 * the Studio tool. The tool is a form: it renders fields, uploads files and
 * shows errors. Every rule about what a valid submission *is* lives here,
 * where it can be tested without a browser, and where the schema's own
 * validation can be checked against it (see src/studio/ingestion-schema.test.mjs).
 *
 * The Studio creates these documents with the signed-in user's own
 * credentials. It never holds a Meta or OpenAI key and never calls either
 * service — it writes a row and stops. Everything after that happens
 * server-side, which is what keeps the credentials off the browser.
 */

import {ARTICLE_CATEGORY_VALUES, DEFAULT_ARTICLE_CATEGORY} from '../content/categories.mjs'
import {buildIngestionId, instagramIdempotencyKey, transcriptIdempotencyKey} from './ids.mjs'
import {parseInstagramUrl} from './instagram-url.mjs'
import {assertNoMachineFields, pickInputFields} from './ownership.mjs'
import {INITIAL_STATUS, STATUS} from './states.mjs'

export const INGESTION_TYPE = 'articleIngestion'

export const SOURCE_TYPE = Object.freeze({
  TRANSCRIPT: 'transcript',
  INSTAGRAM: 'instagram',
})

export const SOURCE_TYPES = Object.freeze(Object.values(SOURCE_TYPE))

/** Articles are written in English unless someone says otherwise. */
export const DEFAULT_OUTPUT_LANGUAGE = 'en'

/**
 * The array member types of `sourceMedia`.
 *
 * They are named rather than left as bare `file` / `image` members so that
 * `_type` is a stable, readable discriminator: "is there something to
 * transcribe?" is answered by looking for a `mediaFile`, not by guessing from
 * a MIME type that is stored on the asset document rather than on the member.
 * The MIME type is still checked, server-side, before any bytes are sent to a
 * transcription service.
 */
export const MEDIA_FILE_TYPE = 'mediaFile'
export const MEDIA_IMAGE_TYPE = 'mediaImage'

/** A transcript shorter than this is a title, not a source. */
export const MIN_TRANSCRIPT_CHARACTERS = 40

/**
 * A caption shorter than this cannot carry an article on its own.
 *
 * The number is the whole difference between two situations that look
 * identical in a form. A long written caption is Alexander writing — it is a
 * source, and an article drawn from it is his. A short one is a label on a
 * video ("Miami, 7am."), and an article drawn from THAT would have to be
 * invented, because there is nothing else there.
 *
 * So a short caption is not an error and not a smaller article: it is a
 * request for the rest of the material. Shared with the pipeline, which
 * applies exactly the same threshold to a caption Instagram returned.
 */
export const MIN_CAPTION_CHARACTERS = 240

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function assetRefOf(member) {
  return member?.asset?._ref ?? member?.asset?._id ?? null
}

/** Every attached audio or video file that actually carries an asset. */
export function audioOrVideoMembers(sourceMedia) {
  if (!Array.isArray(sourceMedia)) return []
  return sourceMedia.filter(
    (member) => member?._type === MEDIA_FILE_TYPE && assetRefOf(member) !== null,
  )
}

/** Every attached still image that actually carries an asset. */
export function imageMembers(sourceMedia) {
  if (!Array.isArray(sourceMedia)) return []
  return sourceMedia.filter(
    (member) => member?._type === MEDIA_IMAGE_TYPE && assetRefOf(member) !== null,
  )
}

/**
 * Everything in a submission that could be written from, weighed.
 *
 * One function, used by the form, by the schema's validation and by the
 * pipeline, so "is there enough here?" has exactly one answer in all three
 * places. An image is deliberately not among the things it counts: a
 * photograph is a cover, and an article written from a photograph would be an
 * article nobody said.
 *
 * @returns {{transcript: boolean, caption: boolean, shortCaption: boolean,
 *            transcribable: boolean, image: boolean, enough: boolean}}
 */
export function describeMaterial(input) {
  const transcriptText = typeof input?.suppliedTranscript === 'string' ? input.suppliedTranscript.trim() : ''
  const captionText = typeof input?.suppliedCaption === 'string' ? input.suppliedCaption.trim() : ''
  const transcribable = audioOrVideoMembers(input?.sourceMedia).length > 0
  const image = imageMembers(input?.sourceMedia).length > 0 || Boolean(input?.preferredCover?.asset)

  const transcript = transcriptText.length >= MIN_TRANSCRIPT_CHARACTERS
  const caption = captionText.length >= MIN_CAPTION_CHARACTERS

  return {
    transcript,
    caption,
    shortCaption: captionText !== '' && !caption,
    shortTranscript: transcriptText !== '' && !transcript,
    transcribable,
    image,
    enough: transcript || caption || transcribable,
  }
}

/**
 * Is this submission runnable?
 *
 * Returns every problem rather than the first one, because a form that reveals
 * its objections one at a time is a form people fill in four times.
 *
 * @returns {{ok: boolean, errors: Array<{field: string, message: string}>}}
 */
export function validateSubmission(input) {
  const errors = []
  const add = (field, message) => errors.push({field, message})

  // An editor cannot set `status`, `articleRef` or `attempts` by filling in a
  // form — but a submission is a plain object and this is the boundary, so it
  // is checked rather than assumed.
  assertNoMachineFields(input, 'submission')

  const sourceType = input?.sourceType
  if (!SOURCE_TYPES.includes(sourceType)) {
    add('sourceType', 'Choose whether this starts from a transcript or from an Instagram link.')
  }

  const material = describeMaterial(input)

  if (sourceType === SOURCE_TYPE.INSTAGRAM) {
    try {
      parseInstagramUrl(input?.instagramUrl)
    } catch (error) {
      add('instagramUrl', error.message)
    }
    // Nothing else is required here, and that is the point of the Instagram
    // path: the caption and the video are on the post, and the run fetches
    // them. Anything the editor fills in as well becomes the fallback the run
    // uses if the post cannot be found — see `resolveSource` in pipeline.mjs.
    if (material.shortTranscript && !material.caption) {
      add('suppliedTranscript', 'That is too short to write an article from.')
    }
  } else if (sourceType === SOURCE_TYPE.TRANSCRIPT) {
    if (hasText(input.instagramUrl)) {
      try { parseInstagramUrl(input.instagramUrl) } catch (error) { add('instagramUrl', error.message) }
    }
    if (!material.enough) {
      if (material.shortCaption) {
        // The specific, common case: a photograph and the one line that went
        // under it. Saying "add a transcript" would be true and unhelpful;
        // saying what is missing and why is the difference between a person
        // pasting more and a person guessing.
        add(
          'suppliedCaption',
          'That caption is too short to write an article from on its own. Paste the full caption, add the transcript, or attach the audio or video.',
        )
      } else if (material.shortTranscript && !material.caption) {
        add('suppliedTranscript', 'That is too short to write an article from.')
      } else if (material.image) {
        add(
          'suppliedTranscript',
          'An image on its own is not something an article can be written from. Add the caption or the transcript, or attach the audio or video.',
        )
      } else {
        add(
          'suppliedTranscript',
          'Paste the transcript or the caption, or attach the audio or video it should be taken from.',
        )
      }
    } else if (material.shortTranscript && !material.caption) {
      add('suppliedTranscript', 'That is too short to write an article from.')
    }
  }

  const category = input?.requestedCategory
  if (category != null && category !== '' && !ARTICLE_CATEGORY_VALUES.includes(category)) {
    add('requestedCategory', 'Choose one of the listed categories.')
  }

  const language = input?.outputLanguage
  if (language != null && language !== '' && !/^[a-z]{2}(-[A-Za-z]{2,8})?$/.test(language)) {
    add('outputLanguage', 'Use a language code such as "en" or "pt-BR".')
  }

  return {ok: errors.length === 0, errors}
}

/**
 * The idempotency key for a submission.
 *
 * Instagram jobs derive it from the shortcode, so the same post is always the
 * same job however many times the link is pasted. Transcript jobs cannot —
 * two transcripts about the same evening are two articles — so the caller
 * supplies randomness, generated once when the form opens. That is what makes
 * a double-click harmless: both clicks carry the same key, so the second
 * create lands on the document the first one made.
 */
export function idempotencyKeyFor(input, {random} = {}) {
  if (hasText(input?.instagramUrl)) {
    return instagramIdempotencyKey(parseInstagramUrl(input.instagramUrl).shortcode)
  }
  return transcriptIdempotencyKey(random)
}

/**
 * A validated submission -> the document to create.
 *
 * Only input fields are carried over — `pickInputFields` drops anything else,
 * so a stray `status` or `articleRef` in the object handed to this function
 * cannot reach the document even before `assertNoMachineFields` complains.
 *
 * The document is created straight into `queued`. There is no "draft job"
 * state: a job that has been submitted is a job that should run, and a job
 * that cannot run yet is the pipeline's `input_required`, set by the pipeline
 * after it has looked.
 */
export function buildIngestionDocument(input, {random} = {}) {
  const {ok, errors} = validateSubmission(input)
  if (!ok) {
    const error = new Error(`submission is not runnable: ${errors.map((e) => e.field).join(', ')}`)
    error.name = 'InvalidSubmissionError'
    error.errors = errors
    throw error
  }

  const idempotencyKey = idempotencyKeyFor(input, {random})
  const fields = pickInputFields(input)

  const document = {
    _id: buildIngestionId(idempotencyKey),
    _type: INGESTION_TYPE,
    ...fields,
    outputLanguage: hasText(fields.outputLanguage)
      ? fields.outputLanguage.trim()
      : DEFAULT_OUTPUT_LANGUAGE,
    requestedCategory: ARTICLE_CATEGORY_VALUES.includes(fields.requestedCategory)
      ? fields.requestedCategory
      : DEFAULT_ARTICLE_CATEGORY,
    // Normalised to a real boolean rather than left as whatever the form sent,
    // because the pipeline tests it with `=== true`: an absent field and a
    // deliberate "no" must be the same thing, and both must be off.
    analyzeMedia: fields.analyzeMedia === true,
    status: INITIAL_STATUS,
    idempotencyKey,
    attempts: 0,
  }

  // The canonical permalink is stored at submission time rather than after the
  // fetch, so the job record shows what was asked for even if the run never
  // reaches Instagram.
  if (hasText(input.instagramUrl)) {
    document.instagramUrl = parseInstagramUrl(input.instagramUrl).permalink
    document.normalizedPermalink = document.instagramUrl
  }

  return document
}

/** True once a job has been handed to the queue and is no longer the form's. */
export function isSubmitted(job) {
  return typeof job?.status === 'string' && job.status !== STATUS.INPUT_REQUIRED
}
