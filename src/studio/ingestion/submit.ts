import type {SanityClient} from '@sanity/client'

import {buildIngestionId} from '../../ingestion/ids.mjs'
import {canSupplement, STATUS} from '../../ingestion/states.mjs'
import {
  MEDIA_FILE_TYPE,
  MEDIA_IMAGE_TYPE,
  SOURCE_TYPE,
  buildIngestionDocument,
  idempotencyKeyFor,
  validateSubmission,
} from '../../ingestion/submission.mjs'

/**
 * From a filled-in form to a queued job.
 *
 * Everything that decides *whether* a submission is valid lives in
 * src/ingestion/submission.mjs, tested without a browser. This file only does
 * the two things that need one: it uploads the attached files, and it writes
 * the document with the signed-in user's own credentials.
 *
 * The Studio holds no Meta or OpenAI key and calls neither service. It writes
 * a row and stops — which is the whole reason those credentials can stay
 * server-side.
 */

export interface IngestionFormState {
  sourceType: string
  instagramUrl: string
  suppliedCaption: string
  suppliedTranscript: string
  mediaFiles: File[]
  coverFile: File | null
  coverAlt: string
  requestedCategory: string
  outputLanguage: string
  editorialNotes: string
  analyzeMedia: boolean
  /**
   * Generated once, when the form is opened or reset.
   *
   * This is what makes a double-click harmless: both clicks carry the same
   * key, so both derive the same document id, so the second create lands on
   * the document the first one made instead of starting a parallel run.
   */
  submissionKey: string
}

export function emptyForm(submissionKey: string): IngestionFormState {
  return {
    sourceType: SOURCE_TYPE.INSTAGRAM,
    instagramUrl: '',
    suppliedCaption: '',
    suppliedTranscript: '',
    mediaFiles: [],
    coverFile: null,
    coverAlt: '',
    requestedCategory: 'market',
    outputLanguage: 'en',
    editorialNotes: '',
    analyzeMedia: false,
    submissionKey,
  }
}

/** A fresh random key. Used for the first form and after every successful send. */
export function newSubmissionKey(): string {
  return globalThis.crypto.randomUUID().replace(/-/g, '')
}

/**
 * Check the form before uploading anything.
 *
 * The files are represented by placeholders here rather than being uploaded
 * first: a submission that is going to be refused should not have cost the
 * editor an upload, and `validateSubmission` only ever asks whether an audio
 * or video member exists.
 */
export function validateForm(form: IngestionFormState) {
  return validateSubmission({
    sourceType: form.sourceType,
    instagramUrl: form.instagramUrl,
    suppliedCaption: form.suppliedCaption,
    suppliedTranscript: form.suppliedTranscript,
    sourceMedia: form.mediaFiles.map((_file, index) => ({
      _type: MEDIA_FILE_TYPE,
      _key: `pending-${index}`,
      asset: {_ref: 'pending'},
    })),
    // A cover the editor has chosen but not yet uploaded. It counts as an
    // image and never as a source, which is what produces the right sentence
    // when somebody submits a photograph and a one-line caption.
    preferredCover: form.coverFile ? {asset: {_ref: 'pending'}} : undefined,
    requestedCategory: form.requestedCategory,
    outputLanguage: form.outputLanguage,
    submissionRevision: form.submissionKey,
  })
}

/**
 * Upload the attachments, then create the job.
 *
 * `createIfNotExists` rather than `create`: a second send of the same form —
 * a double-click, a reconnect, a browser retry — is a no-op on an existing
 * document rather than an error or a duplicate.
 */
export async function submitIngestion(
  client: SanityClient,
  form: IngestionFormState,
): Promise<{id: string; created: boolean; updated?: boolean; blockedStatus?: string}> {
  // The document id is knowable before anything is uploaded, so an
  // already-submitted job — the same reel pasted twice, a double-click that
  // beat the disabled button — costs nothing and returns the existing row.
  const validation = validateForm(form)
  if (!validation.ok) throw new Error('The source needs more material.')
  const plannedId = buildIngestionId(
    idempotencyKeyFor(
      {sourceType: form.sourceType, instagramUrl: form.instagramUrl},
      {random: form.submissionKey},
    ),
  )
  const existing = await client.getDocument<Record<string, unknown> & {_rev?: string; status?: string}>(plannedId)
  if (existing && !canSupplement(existing)) {
    return {id: plannedId, created: false, updated: false, blockedStatus: existing.status}
  }

  const sourceMedia = []

  for (const [index, file] of form.mediaFiles.entries()) {
    const asset = await client.assets.upload('file', file, {filename: file.name})
    sourceMedia.push({
      _key: `media-${form.submissionKey.slice(0, 12)}-${index}`,
      _type: MEDIA_FILE_TYPE,
      asset: {_type: 'reference', _ref: asset._id},
    })
  }

  let preferredCover
  if (form.coverFile) {
    const asset = await client.assets.upload('image', form.coverFile, {
      filename: form.coverFile.name,
    })
    preferredCover = {
      _type: 'image',
      asset: {_type: 'reference', _ref: asset._id},
      // Carried through to the article, where alternative text is required.
      // Left empty here it stays empty there, and the job reports that the
      // draft is not publishable yet rather than inventing a description.
      alt: form.coverAlt.trim() || undefined,
    }
  }

  const document = buildIngestionDocument(
    {
      sourceType: form.sourceType,
      instagramUrl: form.instagramUrl.trim() || undefined,
      suppliedCaption: form.suppliedCaption.trim() || undefined,
      suppliedTranscript: form.suppliedTranscript.trim() || undefined,
      sourceMedia: sourceMedia.length > 0 ? sourceMedia : undefined,
      preferredCover,
      requestedCategory: form.requestedCategory,
      outputLanguage: form.outputLanguage,
      editorialNotes: form.editorialNotes.trim() || undefined,
      analyzeMedia: form.analyzeMedia,
      submissionRevision: form.submissionKey,
    },
    {random: form.submissionKey},
  ) as Record<string, any> & {_id: string}

  if (!existing) {
    await client.createIfNotExists(document as never)
    return {id: document._id, created: true}
  }

  if (!existing._rev) throw new Error('The existing job has no revision.')

  // A corrective submission only adds or deliberately changes editor-owned
  // fields. Empty controls never erase useful material already on the job.
  const nextMedia = sourceMedia.length > 0
    ? [...((existing.sourceMedia as unknown[]) ?? []), ...sourceMedia]
    : existing.sourceMedia
  const candidates: Record<string, unknown> = {
    sourceType: document.sourceType,
    requestedCategory: document.requestedCategory,
    outputLanguage: document.outputLanguage,
    analyzeMedia: document.analyzeMedia,
    ...(document.suppliedCaption ? {suppliedCaption: document.suppliedCaption} : {}),
    ...(document.suppliedTranscript ? {suppliedTranscript: document.suppliedTranscript} : {}),
    ...(document.editorialNotes ? {editorialNotes: document.editorialNotes} : {}),
    ...(nextMedia ? {sourceMedia: nextMedia} : {}),
    ...(preferredCover ? {preferredCover} : {}),
  }
  const changed = Object.fromEntries(
    Object.entries(candidates).filter(
      ([key, value]) => JSON.stringify(existing[key]) !== JSON.stringify(value),
    ),
  )

  if (Object.keys(changed).length === 0) {
    return {id: plannedId, created: false, updated: false, blockedStatus: existing.status}
  }

  await client
    .patch(plannedId)
    .ifRevisionId(existing._rev)
    .set({...changed, submissionRevision: form.submissionKey, status: STATUS.QUEUED})
    .commit({visibility: 'sync'})

  return {id: document._id, created: false, updated: true}
}

export {MEDIA_FILE_TYPE, MEDIA_IMAGE_TYPE, SOURCE_TYPE}
