/**
 * One run of one job — with nothing that touches a network in it.
 *
 * Every side effect arrives as an injected function, the same way
 * src/social/run.mjs takes its platform calls. That is what makes the rules
 * that actually matter testable offline: the lock, the idempotency, what
 * happens when a model returns nonsense, and the several places where the
 * correct behaviour is to write nothing at all.
 *
 * It is also a safety property of the current phase. There is no HTTP in this
 * file, so it cannot call Meta or OpenAI by accident, and a test asserts that.
 *
 * ---------------------------------------------------------------------------
 * The order, and why it is this order
 * ---------------------------------------------------------------------------
 *   1. claim         conditioned on the document revision, so two workers
 *                    cannot both proceed
 *   2. source        the Instagram lookup, or the transcript as supplied
 *   3. IDEMPOTENCY   does the article already exist? checked BEFORE anything
 *                    expensive, so a retry of a job that already produced a
 *                    draft costs one read rather than a transcription and a
 *                    generation
 *   4. transcript    transcribe only when there is nothing to work from, and
 *                    never twice: a transcript an earlier attempt produced is
 *                    read back off the job rather than paid for again
 *   5. look          optional, off by default. What the picture shows, as a
 *                    suggestion for the editor — never as an article fact
 *   6. generate      structured output, validated before it is used, then
 *                    checkpointed so a failed write costs one write, not one
 *                    article
 *   7. cover         the editor's image, or the reel's own thumbnail
 *   8. write         one fenced draft, never over a human — guarded on the
 *                    revision this run read, so a person who
 *                    started editing between the check and the write keeps
 *                    their words
 *   9. gate          keep the safe draft unless server-side auto-publish is
 *                    explicitly enabled and every editorial gate passes
 *  10. finish        publish transactionally, or ask for actionable input
 */

import {isHumanEdited, mapGeneratedArticleToSanity} from './article-mapper.mjs'
import {decideAutoPublish} from './auto-publish.mjs'
import {IngestionError, NEEDS_INPUT_CODES, STAGE, toStoredError} from './errors.mjs'
import {validateGeneratedArticle, warningsOf, ARTICLE_JSON_SCHEMA, ARTICLE_SCHEMA_NAME} from './generated-article.mjs'
import {buildArticleDraftId, buildArticlePublishedId, draftIdFor} from './ids.mjs'
import {assertNoInputFields} from './ownership.mjs'
import {
  PROMPT_VERSION,
  PROVIDER,
  SYSTEM_INSTRUCTIONS,
  buildUserInput,
  fingerprintInput,
} from './prompt.mjs'
import {redactUrl, summarizeText} from './redact.mjs'
import {withRetry} from './retry.mjs'
import {STATUS, assertTransition} from './states.mjs'
import {
  audioOrVideoMembers,
  describeMaterial,
  imageMembers,
  MIN_CAPTION_CHARACTERS,
  MIN_TRANSCRIPT_CHARACTERS,
  SOURCE_TYPE,
} from './submission.mjs'

/** How a run ended, for the caller's log. Not stored on the document. */
export const OUTCOME = Object.freeze({
  /** A draft exists and the job is finished. */
  COMPLETED: 'completed',
  /** The article already existed; this run wrote nothing. */
  IDEMPOTENT: 'idempotent',
  /** Another worker had it, or it was not queued. */
  SKIPPED: 'skipped',
  /** Recorded on the job as `failed` or `input_required`. */
  STOPPED: 'stopped',
})

/**
 * What the Instagram lookup found, recorded on the job.
 *
 * Only meaningful on an Instagram job. `not_found` is the state the manual
 * fallback runs in, and saying so on the document is what stops the article
 * from looking like it lost its source.
 */
export const LOOKUP = Object.freeze({
  FOUND: 'found',
  NOT_FOUND: 'not_found',
})

const noopLogger = {info() {}, warn() {}, error() {}}
const PUBLISHING_STATUS_ID = 'integration.publishing'

function requireEffects(effects, names) {
  for (const name of names) {
    if (typeof effects?.[name] !== 'function') {
      throw new TypeError(`runIngestionJob: effects.${name} must be a function`)
    }
  }
}

function hasText(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * Run one job.
 *
 * @param {object} args
 * @param {object} args.job      the articleIngestion document, as read
 * @param {object} args.effects  every side effect, injected — see requireEffects below
 * @param {() => Date} [args.now]
 * @param {(value: string) => string} args.sha256
 * @param {(ms: number) => Promise<void>} [args.sleep]
 * @param {object} [args.logger]
 * @param {{regenerate?: boolean, autoPublish?: boolean}} [args.options]
 */
export async function runIngestionJob({
  job,
  effects,
  now = () => new Date(),
  sha256,
  sleep,
  logger = noopLogger,
  options = {},
}) {
  requireEffects(effects, [
    'claimJob',
    'patchJob',
    'loadDocument',
    'writeArticleDraft',
  ])
  if (typeof sha256 !== 'function') throw new TypeError('runIngestionJob: sha256 must be a function')

  const jobId = job?._id
  if (typeof jobId !== 'string') throw new TypeError('runIngestionJob: job._id is missing')

  // ---- 1. Only a queued job may be picked up ------------------------------
  //
  // The Function's own filter should already guarantee this; checking again
  // costs nothing and closes the gap between "the event said queued" and "the
  // document says queued", which are two different moments.
  if (job.status !== STATUS.QUEUED) {
    logger.info(`ingestion ${jobId}: not queued (${job.status}); standing down`)
    return {outcome: OUTCOME.SKIPPED, reason: 'not-queued', status: job.status}
  }

  const startedIso = now().toISOString()
  const claimSet = {
    status: assertTransition(STATUS.QUEUED, STATUS.FETCHING_SOURCE),
    lockedAt: startedIso,
    attempts: (job.attempts || 0) + 1,
  }
  // The first claim ever, not the latest one. `lockedAt` carries the latest.
  if (!job.startedAt) claimSet.startedAt = startedIso

  // Conditional on the revision we read. If another worker claimed the job
  // between our read and this write, its revision changed, this write is
  // refused, and we stop having done nothing.
  const claimed = await effects.claimJob({
    id: jobId,
    ifRevisionId: job._rev,
    set: assertNoInputFields(claimSet, `claim of ${jobId}`),
    unset: ['lastError'],
  })

  if (!claimed) {
    logger.info(`ingestion ${jobId}: another run claimed it first`)
    return {outcome: OUTCOME.SKIPPED, reason: 'lost-race'}
  }

  const state = {status: STATUS.FETCHING_SOURCE}

  /** Move the job to `next`, checking the transition on the way. */
  const advance = async (next, set = {}, unset = []) => {
    const target = assertTransition(state.status, next)
    await effects.patchJob({
      id: jobId,
      set: assertNoInputFields({...set, status: target}, `patch of ${jobId}`),
      unset,
    })
    state.status = target
  }

  try {
    if (job.articleRef?._ref) {
      const publishedId = job.articleRef._ref
      if (await effects.loadDocument(publishedId)) throw new IngestionError("article_already_published", {stage: STAGE.WRITE})
      const draft = await effects.loadDocument(draftIdFor(publishedId))
      if (draft && !options.regenerate && job.generation?.submissionRevision === job.submissionRevision) {
        await finish({advance, job, publishedId, now, coverMissing: !draft.coverImage?.asset, coverAltMissing: Boolean(draft.coverImage?.asset) && !draft.coverImage?.alt, generation: job.generation})
        return {outcome: OUTCOME.IDEMPOTENT, articleId: publishedId}
      }
    }
    // ---- 2. The source ----------------------------------------------------
    const source = await resolveSource({job, effects, logger, sleep, now})
    if (Object.keys(source.patch).length > 0) {
      await effects.patchJob({id: jobId, set: assertNoInputFields(source.patch, jobId)})
      job = {...job, ...source.patch}
    }

    // ---- 3. Idempotency: has this job already produced an article? --------
    //
    // Before the two expensive steps, deliberately. A retry after a write that
    // succeeded — the classic case, where the job failed while recording its
    // own success — must cost one read, not another transcription.
    const {draftId, publishedId} = articleIdsFor(job, source)
    if (!job.articleRef?._ref) await effects.patchJob({id: jobId, set: {articleRef: {_type: "reference", _ref: publishedId, _weak: true}}})

    const published = await effects.loadDocument(publishedId)
    if (published) {
      // A human published it. Nothing here may touch a published article, and
      // "regenerate" does not change that: unpublish first.
      throw new IngestionError('article_already_published', {stage: STAGE.WRITE})
    }

    const existingDraft = await effects.loadDocument(draftId)
    if (existingDraft && !options.regenerate && job.generation?.submissionRevision === job.submissionRevision) {
      logger.info(`ingestion ${jobId}: article already drafted; finishing without writing`)
      await finish({
        advance,
        job,
        publishedId,
        now,
        coverMissing: !existingDraft.coverImage?.asset,
        coverAltMissing: Boolean(existingDraft.coverImage?.asset) && !existingDraft.coverImage?.alt,
        generation: job.generation,
      })
      return {outcome: OUTCOME.IDEMPOTENT, articleId: publishedId}
    }

    if (existingDraft && isHumanEdited(existingDraft, job.generation?.articleRev)) {
      // Regeneration is allowed, overwriting somebody's editing is not.
      throw new IngestionError('article_owned_by_editor', {stage: STAGE.WRITE})
    }

    // ---- 4. The transcript ------------------------------------------------
    const transcriptionKey = sha256(JSON.stringify({asset: audioOrVideoMembers(job.sourceMedia)[0]?.asset?._ref ?? null, externalId: source.externalId ?? job.instagramExternalId ?? null}))
    const transcript = await resolveTranscript({
      transcriptionKey,
      job,
      source,
      effects,
      logger,
      sleep,
      advance,
    })

    // The transcript is written to the job the moment it exists, and before
    // anything else can fail. That single patch is what makes a retry cheap:
    // `resolveTranscript` reads it back rather than sending the audio again.
    if (transcript.transcribed && transcript.text) {
      await effects.patchJob({id: jobId, set: {normalizedTranscript: transcript.text, transcriptionKey}})
      job = {...job, normalizedTranscript: transcript.text, transcriptionKey}
    }

    // ---- 7. The cover -----------------------------------------------------
    const cover = await resolveCover({job, source, effects, logger, sleep, jobId})
    if (cover?.assetId && cover.assetId !== job.coverAssetId) {
      // Recorded the moment it exists, so a failure after this point never
      // causes the same image to be fetched and uploaded a second time.
      await effects.patchJob({id: jobId, set: {coverAssetId: cover.assetId}})
    }

    if (cover?.assetId) job = {...job, coverAssetId: cover.assetId}

    // ---- 5. What the picture shows ----------------------------------------
    //
    // Optional, off unless the editor asked for it, and structurally unable to
    // affect the article: the result is patched onto the job and is never part
    // of `generationSource`.
    const mediaAnalysis = await resolveMediaAnalysis({
      job,
      source,
      effects,
      logger,
      sleep,
      advance,
      now,
      jobId,
    })
    if (mediaAnalysis) job = {...job, mediaAnalysis}

    // ---- 6. Generation ----------------------------------------------------
    await advance(STATUS.GENERATING, {
      normalizedTranscript: transcript.text || undefined,
    })

    const generationSource = {
      transcript: transcript.text,
      caption: source.caption,
      editorialNotes: job.editorialNotes,
      language: job.outputLanguage || 'en',
      category: job.requestedCategory,
    }

    const inputHash = fingerprintInput(generationSource, sha256)
    const {generated, response} = await resolveGeneration({
      job,
      jobId,
      effects,
      generationSource,
      inputHash,
      logger,
      sleep,
      now,
      regenerate: options.regenerate === true,
    })

    // ---- 8. The write -----------------------------------------------------
    const takenSlugs = new Set(
      typeof effects.loadTakenSlugs === 'function'
        ? await effects.loadTakenSlugs({exceptId: publishedId})
        : [],
    )

    const {document, coverMissing, coverAltMissing} = mapGeneratedArticleToSanity({
      generated,
      job,
      draftId,
      cover,
      isSlugTaken: (slug) => takenSlugs.has(slug),
      now,
    })

    document.sourceUrl = job.normalizedPermalink || job.instagramUrl || undefined
    document.outputLanguage = job.outputLanguage || "en"
    document.ingestionRef = {_type: "reference", _ref: jobId, _weak: true}
    document.generationProvenance = {provider: PROVIDER, model: response?.model ?? null, promptVersion: PROMPT_VERSION, inputHash, generatedAt: now().toISOString()}
    document.editorialWarnings = warningsOf(generated).map(warning => ({...warning, _type: "editorialWarning"}))

    // Conditioned on the revision this run read at step 3. Between that read
    // and this write there is a window — a short one, but it spans a
    // transcription and a generation — in which a person can open the draft
    // and start typing. Without the guard, `createOrReplace` would take their
    // work away; with it, the write is refused and the job says why.
    const written = await withRetry(
      () => effects.writeArticleDraft({document, jobId, ifRevisionId: existingDraft?._rev ?? null}),
      {
        sleep,
        onRetry: (attempt) => logger.warn(`ingestion ${jobId}: write retry ${attempt}`),
      },
    )

    // ---- 9. Finish --------------------------------------------------------
    const generation = {
      provider: PROVIDER,
      model: response?.model ?? null,
      promptVersion: PROMPT_VERSION,
      inputHash,
      responseId: response?.responseId ?? null,
      generatedAt: now().toISOString(),
      warnings: warningsOf(generated).map(warning => ({...warning, _type: "ingestionWarning"})),
      // Set when this run reused an article an earlier attempt had already
      // paid for. Without it the record would claim a generation that did not
      // happen on this attempt.
      reusedGeneration: response?.reused === true || undefined,
      usage: response?.usage ?? undefined,
      // The revision as written. Anything else later means a person edited it.
      articleRev: written?.rev ?? null,
      submissionRevision: job.submissionRevision ?? null,
    }

    const publishingStatus =
      options.autoPublish === true
        ? await effects.loadDocument(PUBLISHING_STATUS_ID)
        : null
    const publication = decideAutoPublish({
      enabled: options.autoPublish === true,
      job,
      article: document,
      warnings: generation.warnings,
      visualWarnings: mediaAnalysis?.warnings ?? job.mediaAnalysis?.warnings ?? [],
      publishingReady:
        publishingStatus?.status === 'connected' &&
        publishingStatus?.publishingConfigured === true,
    })

    if (publication.publish) {
      if (typeof effects.publishArticle !== 'function') {
        throw new IngestionError('write_failed', {
          stage: STAGE.WRITE,
          detail: 'automatic publication is enabled but publishArticle is unavailable',
        })
      }
      await effects.publishArticle({
        document,
        draftRevision: written?.rev,
        jobId,
        publishedId,
        publishedAt: now().toISOString(),
        generation,
      })
    } else {
      await finish({
        advance,
        job,
        publishedId,
        now,
        coverMissing,
        coverAltMissing,
        generation,
        status: publication.status,
        attentionMessage: publication.message,
      })
    }

    logger.info(
      `ingestion ${jobId}: drafted ${publishedId}`,
      summarizeText(transcript.text),
      coverMissing ? '(no cover)' : '(cover set)',
    )

    return {
      outcome: OUTCOME.COMPLETED,
      articleId: publishedId,
      status: publication.status,
      warnings: generation.warnings,
    }
  } catch (error) {
    const stored = toStoredError(error, {stage: STAGE.SOURCE, now})
    const target = NEEDS_INPUT_CODES.includes(stored.code) ? STATUS.INPUT_REQUIRED : STATUS.FAILED

    // The detailed reason goes to the log, never to the document: the dataset
    // is public, and an upstream message is exactly where a signed URL would
    // appear. `stored.message` is chosen from a fixed table by code.
    logger.error(
      `ingestion ${jobId}: stopped at ${stored.stage} (${stored.code})`,
    )

    try {
      await advance(target, {lastError: stored, completedAt: now().toISOString()}, ['lockedAt'])
    } catch (patchError) {
      // The job is left locked. The worker's stale-lock sweep is what recovers
      // it; losing the run is better than throwing away the reason it failed.
      logger.error(`ingestion ${jobId}: could not record the failure`)
    }

    return {outcome: OUTCOME.STOPPED, status: target, error: stored}
  }
}

/**
 * Which article this job owns.
 *
 * Sticky, and that is the point. Once a run has recorded an `articleRef`, that
 * is the article — recomputing it would let the id move under a job whose
 * circumstances changed between runs, and a moved id means a second article.
 *
 * The derived shapes are the ones the model calls for:
 *
 *   instagram, media found     article.social.instagram.<externalId>
 *   transcript                 article.ingestion.<key>
 *   instagram, media NOT found article.ingestion.<key>
 *
 * That last case is the fallback path: the post could not be looked up but the
 * editor supplied a transcript, so the run continues and the article is
 * identified by the job rather than by a post id nobody could obtain.
 */
function articleIdsFor(job, source) {
  const recorded = job.articleRef?._ref
  if (typeof recorded === 'string' && recorded !== '') {
    return {publishedId: recorded, draftId: draftIdFor(recorded)}
  }

  const externalId = source.externalId ?? job.instagramExternalId
  const jobForId =
    job.sourceType === SOURCE_TYPE.INSTAGRAM && !externalId
      ? {...job, sourceType: SOURCE_TYPE.TRANSCRIPT}
      : {...job, instagramExternalId: externalId}

  const publishedId = buildArticlePublishedId(jobForId)
  return {publishedId, draftId: buildArticleDraftId(jobForId)}
}

/**
 * Step 2 — what are we working from?
 *
 * Returns `{caption, transcribable, externalId, patch}`. `patch` is what the
 * job should record about the source, and is applied by the caller so that
 * this function stays free of ordering decisions.
 */
async function resolveSource({job, effects, logger, sleep, now}) {
  // Whatever the editor typed into the caption box. It outranks the caption
  // Instagram returns, for the same reason a supplied transcript outranks a
  // machine one: it is the version a person chose to hand over.
  const suppliedCaption = hasText(job.suppliedCaption) ? job.suppliedCaption.trim() : null

  if (job.sourceType !== SOURCE_TYPE.INSTAGRAM) {
    return {caption: suppliedCaption, transcribable: null, externalId: null, patch: {}}
  }

  let media
  try {
    if (typeof effects.fetchInstagramMedia !== 'function') throw new IngestionError('instagram_not_configured', {stage: STAGE.SOURCE})
    const permalink = job.normalizedPermalink || job.instagramUrl
    media = await withRetry(() => effects.fetchInstagramMedia({permalink}), {sleep})
  } catch (error) {
    if (!describeMaterial(job).enough && !hasText(job.normalizedTranscript)) throw error
    media = null
  }
  if (!media) {
    // Not found on the connected account — an old post, somebody else's post,
    // or one beyond the page limit. This is the moment the manual path exists
    // for: if the editor already handed over enough material, the run simply
    // continues on it and nobody has to start again.
    //
    // "Enough" is the same question the form asked, answered by the same
    // function, so a submission the form accepted cannot be refused here.
    const material = describeMaterial(job)
    if (material.enough || hasText(job.normalizedTranscript)) {
      logger.warn(`ingestion ${job._id}: post not found; continuing from what the editor supplied`)
      return {
        caption: suppliedCaption,
        transcribable: null,
        coverUrl: null,
        externalId: null,
        // Recorded so the job explains itself afterwards. Without it, a job
        // holding a link and no post details reads like a run that never got
        // as far as looking.
        patch: {instagramLookup: LOOKUP.NOT_FOUND},
      }
    }
    throw new IngestionError('instagram_media_not_found', {stage: STAGE.SOURCE})
  }

  return {
    caption: suppliedCaption ?? media.caption ?? null,
    // Platform media URLs are short-lived and signed. They are a fetch
    // instruction for this minute, never something to store.
    transcribable: media.mediaType === 'VIDEO' && media.mediaUrl ? {url: media.mediaUrl} : null,
    coverUrl: media.thumbnailUrl || (media.mediaType !== 'VIDEO' ? media.mediaUrl : null) || null,
    externalId: media.externalId,
    patch: {
      instagramExternalId: media.externalId,
      normalizedPermalink: media.permalink,
      // The API's caption, kept whether or not it is the one that gets used.
      // It records what the post said; `suppliedCaption` records what the
      // editor decided to work from, and the two are worth telling apart.
      sourceCaption: media.caption || '',
      sourcePublishedAt: media.publishedAt || undefined,
      sourceMediaType: media.mediaType,
      instagramLookup: LOOKUP.FOUND,
    },
  }
}

/**
 * Step 4 — the text the article is written from.
 *
 * A supplied transcript wins, always, and is never re-transcribed: it is
 * Alexander's own correction of what a machine heard, and paying to overwrite
 * it with the machine's version would be exactly backwards.
 */
async function resolveTranscript({job, source, effects, logger, sleep, advance, transcriptionKey}) {
  if (hasText(job.suppliedTranscript)) {
    if (job.suppliedTranscript.trim().length < MIN_TRANSCRIPT_CHARACTERS && (!hasText(source.caption) || source.caption.trim().length < MIN_CAPTION_CHARACTERS)) throw new IngestionError("source_missing", {stage: STAGE.SOURCE})
    return {text: job.suppliedTranscript.trim(), transcribed: false}
  }

  // A transcript an earlier attempt already produced. Transcription is the
  // most expensive single thing this pipeline does, and its result does not
  // change between attempts — so a retry that sent the audio again would be
  // paying twice for the same words. Step 4 writes it the moment it exists,
  // before anything downstream can fail.
  if (hasText(job.normalizedTranscript) && (!job.transcriptionKey || job.transcriptionKey === transcriptionKey)) {
    logger.info(`ingestion ${job._id}: reusing the transcript from an earlier attempt`)
    return {text: job.normalizedTranscript.trim(), transcribed: false, reused: true}
  }

  const attached = audioOrVideoMembers(job.sourceMedia)
  const hasSomethingToTranscribe = Boolean(source.transcribable) || attached.length > 0

  if (!hasSomethingToTranscribe) {
    // A long written caption is a legitimate source — it is his own writing.
    // A short one is a label on a video, and writing an article from it would
    // mean inventing the article.
    if (hasText(source.caption) && source.caption.trim().length >= MIN_CAPTION_CHARACTERS) {
      logger.info(`ingestion ${job._id}: no audio; writing from the caption alone`)
      return {text: '', transcribed: false, fromCaption: true}
    }
    throw new IngestionError('source_missing', {stage: STAGE.SOURCE})
  }

  if (typeof effects.transcribeMedia !== 'function') {
    throw new IngestionError('transcription_not_configured', {stage: STAGE.TRANSCRIPTION})
  }
  if (!source.transcribable && typeof effects.readAsset !== 'function') {
    throw new IngestionError('transcription_not_configured', {stage: STAGE.TRANSCRIPTION})
  }
  if (source.transcribable && typeof effects.downloadMedia !== 'function') {
    throw new IngestionError('transcription_not_configured', {stage: STAGE.TRANSCRIPTION})
  }

  await advance(STATUS.TRANSCRIBING)

  // The reel's own audio first when there is one; otherwise the first attached
  // file. Only one source is transcribed — several would be several articles.
  const media = source.transcribable
    ? await withRetry(() => effects.downloadMedia({url: source.transcribable.url}), {
        sleep,
        onRetry: (attempt) => logger.warn(`ingestion ${job._id}: media download retry ${attempt}`),
      })
    : await effects.readAsset({assetRef: attached[0].asset._ref})

  const result = await withRetry(
    () =>
      effects.transcribeMedia({
        bytes: media.bytes,
        contentType: media.contentType,
        filename: media.filename,
        language: job.outputLanguage,
      }),
    {sleep, onRetry: (attempt) => logger.warn(`ingestion ${job._id}: transcription retry ${attempt}`)},
  )

  const text = String(result?.text ?? '').trim()
  if (text.length < MIN_TRANSCRIPT_CHARACTERS) throw new IngestionError('transcription_empty', {stage: STAGE.TRANSCRIPTION})

  logger.info(`ingestion ${job._id}: transcribed`, summarizeText(text))
  return {text, transcribed: true, model: result?.model}
}

/**
 * Step 5 — what the picture shows.
 *
 * Off unless the editor ticked the box, and structurally unable to change the
 * article: the result is patched onto the job and is never added to
 * `generationSource`. There is therefore no path at all by which "the model
 * thought it saw a restaurant" becomes a sentence saying he was in one. That
 * is not a rule this file remembers to follow — it is the absence of an
 * argument, and the test that asserts it reads the generation input.
 *
 * What it is for is the two things a person actually wants help with: a first
 * draft of the alternative text, and a list of what is visibly in frame, so
 * the editor can tell at a glance whether the cover suits the piece. Both are
 * suggestions, stored as suggestions, and shown as suggestions.
 *
 * It cannot fail the job. A model that will not describe a photograph is not a
 * reason to lose a finished article, so every failure here is logged, recorded
 * on the job as a warning, and stepped over.
 */
async function resolveMediaAnalysis({job, source, effects, logger, sleep, advance, now, jobId}) {
  if (job.analyzeMedia !== true) return null
  if (typeof effects.analyzeImage !== 'function') {
    logger.info(`ingestion ${jobId}: a description was asked for, but analysis is not configured`)
    return null
  }

  const image = imageSourceFor({job, source})
  if (!image) {
    logger.info(`ingestion ${jobId}: a description was asked for, but there is no image`)
    return null
  }

  // Already done, for this exact image, on an earlier attempt.
  if (job.mediaAnalysis?.imageKey === image.key) {
    logger.info(`ingestion ${jobId}: reusing the description from an earlier attempt`)
    return job.mediaAnalysis
  }

  await advance(STATUS.ANALYZING_MEDIA)

  try {
    const loaded = await loadImageBytes({image, effects, sleep})
    const result = await withRetry(
      () => effects.analyzeImage({bytes: loaded.bytes, contentType: loaded.contentType}),
      {
        sleep,
        onRetry: (attempt) => logger.warn(`ingestion ${jobId}: description retry ${attempt}`),
      },
    )

    const analysis = {
      imageKey: image.key,
      altSuggestion: cleanLine(result?.altSuggestion, 160),
      visualElements: cleanList(result?.visualElements, 12, 80),
      notes: cleanList(result?.notes, 6, 200),
      warnings: cleanList(result?.warnings, 6, 200),
      model: typeof result?.model === 'string' ? result.model : null,
      generatedAt: now().toISOString(),
    }

    await effects.patchJob({id: jobId, set: {mediaAnalysis: analysis}})
    logger.info(`ingestion ${jobId}: the image was described`)
    return analysis
  } catch (error) {
    logger.warn(`ingestion ${jobId}: the image could not be described; carrying on`)
    const analysis = {
      imageKey: image.key,
      altSuggestion: null,
      visualElements: [],
      notes: [],
      warnings: ['The image could not be described. Write the alternative text by hand.'],
      model: null,
      generatedAt: now().toISOString(),
    }
    await effects.patchJob({
      id: jobId,
      set: {mediaAnalysis: analysis},
    })
    return analysis
  }
}

/** One line of model output, whitespace-collapsed and capped. Null when empty. */
function cleanLine(value, max) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().replace(/\s+/g, ' ')
  return trimmed === '' ? null : trimmed.slice(0, max)
}

/** A list of short strings, capped in both item length and count. */
function cleanList(value, maxItems, maxChars) {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => cleanLine(entry, maxChars))
    .filter((entry) => entry !== null)
    .slice(0, maxItems)
}

/**
 * Which image gets looked at.
 *
 * The editor's own cover first, because it is the one that will be on the
 * page; then a still they attached; then the reel's thumbnail. `key` is what
 * makes the step idempotent across attempts — an asset id, or a URL with its
 * query string removed, so a second attempt against the same picture
 * recognises itself. The query string is removed rather than kept because a
 * platform link carries its signature there and this value is stored on a
 * document anyone can read.
 */
function imageSourceFor({job, source}) {
  const preferred = job.preferredCover?.asset?._ref
  if (preferred) return {kind: 'asset', assetRef: preferred, key: preferred}

  if (job.coverAssetId) return {kind: "asset", assetRef: job.coverAssetId, key: job.coverAssetId}
  const attached = imageMembers(job.sourceMedia)[0]?.asset?._ref
  if (attached) return {kind: 'asset', assetRef: attached, key: attached}

  if (source?.coverUrl) {
    return {kind: 'url', url: source.coverUrl, key: "instagram:" + (source.externalId || job._id)}
  }

  return null
}

async function loadImageBytes({image, effects, sleep}) {
  if (image.kind === 'asset') {
    if (typeof effects.readImageAsset !== 'function') {
      throw new IngestionError('media_unsupported', {
        stage: STAGE.COVER,
        detail: 'readImageAsset is not configured',
      })
    }
    return effects.readImageAsset({assetRef: image.assetRef})
  }

  if (typeof effects.downloadImage !== 'function') {
    throw new IngestionError('media_unsupported', {
      stage: STAGE.COVER,
      detail: 'downloadImage is not configured',
    })
  }
  return withRetry(() => effects.downloadImage({url: image.url}), {sleep})
}

/**
 * Step 6 — the article, generated once per set of inputs.
 *
 * The checkpoint is the reason this is a function rather than four lines.
 * Generation is the second expensive call in a run and the one most likely to
 * be followed by a failure that has nothing to do with it: a write that times
 * out, a slug query that answers 500, a function that runs out of time between
 * the two. Without a checkpoint, "Try again" after any of those buys a second
 * article from the model and throws the first one away.
 *
 * It is keyed on the fingerprint of everything that determines the output, the
 * prompt version included, so a stored article is only ever reused for the
 * inputs that produced it. Change the transcript, the caption, the notes, the
 * language, the category or the instructions and the fingerprint changes, and
 * the model is asked again.
 *
 * Regeneration ignores the checkpoint, because ignoring it is the whole
 * request.
 */
async function resolveGeneration({
  job,
  jobId,
  effects,
  generationSource,
  inputHash,
  logger,
  sleep,
  now,
  regenerate,
}) {
  const checkpoint = job.generationCheckpoint
  if (!regenerate && checkpoint?.inputHash === inputHash && hasText(checkpoint.article)) {
    try {
      const generated = validateGeneratedArticle(JSON.parse(checkpoint.article))
      logger.info(`ingestion ${jobId}: reusing the article an earlier attempt already wrote`)
      return {
        generated,
        response: {
          model: checkpoint.model ?? null,
          responseId: checkpoint.responseId ?? null,
          usage: undefined,
          reused: true,
        },
      }
    } catch (error) {
      // A stored article that no longer validates — the schema moved, or it
      // was truncated — is discarded rather than trusted. Paying for the
      // article again is the right price for that.
      logger.warn(`ingestion ${jobId}: the stored article is no longer usable; writing a new one`)
    }
  }

  if (typeof effects.generateArticle !== "function") throw new IngestionError("generation_not_configured", {stage: STAGE.GENERATION})
  const response = await withRetry(
    () =>
      effects.generateArticle({
        instructions: SYSTEM_INSTRUCTIONS,
        input: buildUserInput(generationSource),
        schemaName: ARTICLE_SCHEMA_NAME,
        schema: ARTICLE_JSON_SCHEMA,
      }),
    {sleep, onRetry: (attempt) => logger.warn(`ingestion ${jobId}: generation retry ${attempt}`)},
  )

  // Validated before a single field of it is used. An invalid response
  // produces no article at all — there is no partial write below this line.
  const generated = validateGeneratedArticle(response?.value)

  await effects.patchJob({
    id: jobId,
    set: {
      generationCheckpoint: {
        inputHash,
        promptVersion: PROMPT_VERSION,
        model: response?.model ?? null,
        responseId: response?.responseId ?? null,
        article: JSON.stringify(generated),
        generatedAt: now().toISOString(),
      },
    },
  })

  return {generated, response}
}

/**
 * Step 7 — the cover.
 *
 * The editor's image if they attached one; otherwise the reel's own thumbnail,
 * uploaded once. Never invented, and never described: the alternative text
 * comes from the person who attached the image, and stays empty when nobody
 * did, which leaves the draft honestly incomplete.
 */
async function resolveCover({job, source, effects, logger, sleep, jobId}) {
  const preferred = job.preferredCover?.asset?._ref
  if (preferred) {
    return {assetId: preferred, alt: job.preferredCover.alt || ''}
  }

  const attached = imageMembers(job.sourceMedia)[0]?.asset?._ref
  if (attached) return {assetId: attached, alt: ""}

  // Already uploaded by an earlier attempt at this job.
  if (job.coverAssetId) return {assetId: job.coverAssetId, alt: ''}

  if (!source.coverUrl || typeof effects.uploadImageFromUrl !== 'function') return null

  try {
    const assetId = await withRetry(
      () => effects.uploadImageFromUrl({url: source.coverUrl, label: jobId}),
      {sleep},
    )
    return assetId ? {assetId, alt: ''} : null
  } catch (error) {
    // A missing cover is an editorial gap, not a reason to lose an article
    // that is otherwise finished. The job ends in needs_cover and says so.
    logger.warn(`ingestion ${jobId}: cover could not be copied`)
    return null
  }
}

/** Step 9 — record the end state. The only two ways a run finishes well. */
async function finish({advance, job, publishedId, now, coverMissing, coverAltMissing, generation, status, attentionMessage}) {
  const needsCover = coverMissing || coverAltMissing
  const set = {
    completedAt: now().toISOString(),
    articleRef: {_type: 'reference', _ref: publishedId, _weak: true},
  }
  if (generation) set.generation = generation
  if (attentionMessage) set.attentionMessage = attentionMessage

  await advance(status || (needsCover ? STATUS.NEEDS_COVER : STATUS.READY_FOR_REVIEW), set, ['lockedAt'])
}
