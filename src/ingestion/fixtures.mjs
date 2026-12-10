/**
 * Test material for the ingestion pipeline. Not a test file, so the runner
 * ignores it.
 *
 * Nothing here contacts anything. `makeEffects` builds a complete set of
 * injected side effects backed by plain objects, and records every call, so a
 * test can assert not only what happened but what was never attempted — which
 * is where most of the guarantees in this project live.
 */

import {STATUS} from './states.mjs'
import {MEDIA_FILE_TYPE, SOURCE_TYPE} from './submission.mjs'

/** A transcript long enough to be a real source. */
export const TRANSCRIPT = [
  'So the thing nobody says about the condo market here is that the maintenance is the product.',
  'You can put marble in the lobby, and if the elevators are out for three weeks in August, nobody cares about the marble.',
  'I have watched two buildings on the same street go completely different ways on exactly that.',
].join(' ')

export function ingestionJob(overrides = {}) {
  return {
    _id: 'ingestion.tr-9f2c4a6e1b3d4f50',
    _type: 'articleIngestion',
    _rev: 'rev-1',
    sourceType: SOURCE_TYPE.TRANSCRIPT,
    instagramUrl: 'https://www.instagram.com/reel/Dal4KnxRo1k/',
    normalizedPermalink: 'https://www.instagram.com/reel/Dal4KnxRo1k/',
    suppliedTranscript: TRANSCRIPT,
    requestedCategory: 'market',
    outputLanguage: 'en',
    status: STATUS.QUEUED,
    idempotencyKey: 'tr-9f2c4a6e1b3d4f50',
    attempts: 0,
    ...overrides,
  }
}

export function instagramJob(overrides = {}) {
  return ingestionJob({
    _id: 'ingestion.ig-Dal4KnxRo1k',
    sourceType: SOURCE_TYPE.INSTAGRAM,
    idempotencyKey: 'ig-Dal4KnxRo1k',
    suppliedTranscript: undefined,
    instagramUrl: 'https://www.instagram.com/reel/Dal4KnxRo1k/',
    normalizedPermalink: 'https://www.instagram.com/reel/Dal4KnxRo1k/',
    ...overrides,
  })
}

export function attachedAudio(overrides = {}) {
  return {
    _type: MEDIA_FILE_TYPE,
    _key: 'm0',
    asset: {_ref: 'file-abc123def456-mp3'},
    ...overrides,
  }
}

/** What the Instagram client returns, already normalised. */
export function instagramMedia(overrides = {}) {
  return {
    externalId: '17912345678901234',
    mediaType: 'VIDEO',
    caption: 'The vote over a 34-year landmark.',
    permalink: 'https://www.instagram.com/reel/Dal4KnxRo1k/',
    publishedAt: '2026-08-01T14:03:00.000Z',
    mediaUrl: 'https://scontent.cdninstagram.com/v/video.mp4?signed=1',
    thumbnailUrl: 'https://scontent.cdninstagram.com/v/thumb.jpg?signed=1',
    ...overrides,
  }
}

/** A valid structured-output response. */
export function generatedArticle(overrides = {}) {
  return {
    title: 'The maintenance is the product',
    slugBase: 'the-maintenance-is-the-product',
    kicker: 'Market note',
    excerpt:
      'Two buildings on the same street, and the difference was never the lobby. A note on what owners actually buy.',
    category: 'market',
    seoTitle: null,
    seoDescription: null,
    sections: [
      {type: 'paragraph', text: 'Nobody says the quiet part about the condo market here.', items: null},
      {type: 'h2', text: 'What owners actually buy', items: null},
      {
        type: 'paragraph',
        text: 'You can put marble in the lobby. If the elevators are out for three weeks in August, nobody cares about the marble.',
        items: null,
      },
      {type: 'bulletList', text: null, items: ['Elevators', 'Water intrusion', 'The reserve study']},
    ],
    factualWarnings: [],
    editorialWarnings: [],
    ...overrides,
  }
}

/**
 * A complete, offline set of injected effects.
 *
 * `calls` records everything, so a test can assert that transcription was
 * never attempted, or that exactly one write happened.
 */
export function makeEffects(overrides = {}) {
  const calls = {
    claimJob: [],
    patchJob: [],
    loadDocument: [],
    fetchInstagramMedia: [],
    downloadMedia: [],
    readAsset: [],
    transcribeMedia: [],
    generateArticle: [],
    uploadImageFromUrl: [],
    writeArticleDraft: [],
    publishArticle: [],
    loadTakenSlugs: [],
  }

  const documents = new Map(overrides.documents ?? [])

  const effects = {
    calls,
    documents,

    async claimJob(args) {
      calls.claimJob.push(args)
      return overrides.claimSucceeds === false ? false : true
    },

    async patchJob(args) {
      calls.patchJob.push(args)
    },

    async loadDocument(id) {
      calls.loadDocument.push(id)
      return documents.get(id) ?? null
    },

    async fetchInstagramMedia(args) {
      calls.fetchInstagramMedia.push(args)
      if (overrides.instagramMedia === null) return null
      return overrides.instagramMedia ?? instagramMedia()
    },

    async downloadMedia(args) {
      calls.downloadMedia.push(args)
      return {
        bytes: new Uint8Array([1, 2, 3]),
        contentType: 'video/mp4',
        filename: 'reel.mp4',
      }
    },

    async readAsset(args) {
      calls.readAsset.push(args)
      return {bytes: new Uint8Array([1, 2, 3]), contentType: 'audio/mpeg', filename: 'note.mp3'}
    },

    async transcribeMedia(args) {
      calls.transcribeMedia.push(args)
      if (overrides.transcript === '') return {text: '', model: 'gpt-transcribe'}
      return {text: overrides.transcript ?? TRANSCRIPT, model: 'gpt-transcribe'}
    },

    async generateArticle(args) {
      calls.generateArticle.push(args)
      if (overrides.generateThrows) throw overrides.generateThrows
      return {
        // `hasOwn`, not `??`: a test that passes `generated: null` is testing
        // what happens when the model returns nothing usable.
        value: Object.hasOwn(overrides, 'generated') ? overrides.generated : generatedArticle(),
        model: 'gpt-article-test',
        responseId: 'resp_123',
        usage: {inputTokens: 900, outputTokens: 700, totalTokens: 1600},
      }
    },

    async uploadImageFromUrl(args) {
      calls.uploadImageFromUrl.push(args)
      return overrides.uploadedAssetId ?? 'image-uploaded123-640x1136-jpg'
    },

    async writeArticleDraft(args) {
      calls.writeArticleDraft.push(args)
      documents.set(args.document._id, {...args.document, _rev: 'article-rev-1'})
      return {rev: 'article-rev-1'}
    },

    async publishArticle(args) {
      calls.publishArticle.push(args)
      documents.delete(args.document._id)
      documents.set(args.publishedId, {...args.document, _id: args.publishedId, _rev: 'published-rev-1'})
    },

    async loadTakenSlugs(args) {
      calls.loadTakenSlugs.push(args)
      return overrides.takenSlugs ?? []
    },
  }

  // A test that wants an effect to be absent — to prove the pipeline notices —
  // passes `{transcribeMedia: undefined}`. `Object.hasOwn` is what tells that
  // apart from "not mentioned", which is why the default cannot simply be
  // spread over.
  for (const name of Object.keys(calls)) {
    if (!Object.hasOwn(overrides, name)) continue
    if (typeof overrides[name] === 'function') effects[name] = overrides[name]
    else delete effects[name]
  }

  return effects
}

/** Deterministic stand-in for a real hash. */
export const fakeSha256 = (value) => `sha-${String(value).length}`

/** Sleeps instantly, so retry backoff costs no test time. */
export const noSleep = async () => {}

/** Collects log lines instead of printing them. */
export function recordingLogger() {
  const lines = []
  return {
    lines,
    info: (...args) => lines.push(['info', ...args]),
    warn: (...args) => lines.push(['warn', ...args]),
    error: (...args) => lines.push(['error', ...args]),
  }
}
