/**
 * A validated generated article -> the Sanity draft document.
 *
 * Deterministic and pure: the same generation plus the same cover produces the
 * same document, byte for byte, which is what lets a retry recognise that it
 * has nothing to do.
 *
 * Three rules are enforced here rather than trusted to the model:
 *
 *   1. The document id is always a draft id, derived from the job. There is no
 *      argument by which this function could address a published article.
 *   2. The slug is checked against the ones already in use. Two articles
 *      claiming one URL is the failure this project can least afford, and
 *      Sanity's own uniqueness validation would only catch it at publish time,
 *      in front of the editor.
 *   3. A cover with no description is left without one, and reported. The
 *      article schema requires alternative text, so the draft stays unsavable
 *      until a human writes it — which is the correct outcome. Inventing a
 *      description of an image nobody looked at is not.
 */

import {buildArticleDraftId, isDraftId} from './ids.mjs'
import {sectionsToPortableText} from './portable-text.mjs'

/**
 * Article fields this mapper may legitimately leave out.
 *
 * It exists for the writer, not for the mapper. A run that rewrites an
 * existing draft does it as a guarded patch rather than a replace — the guard
 * is what stops it overwriting an editor who started typing — and a patch only
 * sets what it is given. Without this list, a second generation that dropped
 * the kicker would leave the first generation's kicker sitting in the draft,
 * attached to an article that no longer has one.
 */
export const OPTIONAL_ARTICLE_FIELDS = Object.freeze([
  'kicker',
  'seoTitle',
  'seoDescription',
  'coverImage',
])

/** `Miami's condo problem` -> `miamis-condo-problem` */
export function slugify(value) {
  return String(value ?? '')
    .normalize('NFKD')
    // Strip the combining marks NFKD just separated out, so "Café" and "Cafe"
    // do not become two URLs.
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96)
    .replace(/-+$/g, '')
}

/**
 * A slug nobody else is using.
 *
 * Suffixes rather than fails: an article whose natural slug is taken still
 * deserves to exist, and `-2` is a URL a human can improve before publishing.
 * The cap exists so a broken `isTaken` cannot spin.
 */
export function buildUniqueSlug(base, isTaken = () => false) {
  const root = slugify(base) || 'article'
  if (!isTaken(root)) return root
  for (let suffix = 2; suffix <= 50; suffix += 1) {
    const candidate = `${root.slice(0, 92)}-${suffix}`
    if (!isTaken(candidate)) return candidate
  }
  throw new Error(`could not find a free slug for ${JSON.stringify(root)}`)
}

/**
 * @param {object} args
 * @param {object} args.generated  output of validateGeneratedArticle
 * @param {object} args.job        the ingestion job
 * @param {string} args.draftId    where to write. The caller derives it, and
 *                                 this refuses anything that is not a draft.
 * @param {{assetId: string, alt?: string} | null} [args.cover]
 * @param {(slug: string) => boolean} [args.isSlugTaken]
 * @param {() => Date} [args.now]
 * @returns {{document: object, coverMissing: boolean, coverAltMissing: boolean}}
 */
export function mapGeneratedArticleToSanity({
  generated,
  job,
  draftId,
  cover = null,
  isSlugTaken = () => false,
  now = () => new Date(),
}) {
  const _id = draftId ?? buildArticleDraftId(job)
  if (!isDraftId(_id)) {
    // The single rule this project would most regret losing. A mapper that
    // could return a published id is a mapper that could publish.
    throw new Error(`refusing to map an article onto a published id: ${_id}`)
  }
  const slug = buildUniqueSlug(generated.slugBase || generated.title, isSlugTaken)

  const document = {
    _id,
    _type: 'article',
    title: generated.title,
    slug: {_type: 'slug', current: slug},
    excerpt: generated.excerpt,
    body: sectionsToPortableText(generated.sections),
    // The editor's choice wins over the model's when they disagree: they asked
    // for a category, the model was told which ones exist and guessed.
    category: job?.requestedCategory || generated.category,
    publishedAt: now().toISOString(),
    featured: false,
  }

  if (generated.kicker) document.kicker = generated.kicker
  if (generated.seoTitle) document.seoTitle = generated.seoTitle
  if (generated.seoDescription) document.seoDescription = generated.seoDescription

  const coverAltMissing = Boolean(cover) && !String(cover.alt || '').trim()

  if (cover?.assetId) {
    document.coverImage = {
      _type: 'image',
      asset: {_type: 'reference', _ref: cover.assetId},
    }
    // Only set when there is something real to set. An empty string would
    // satisfy nothing and would look, in the Studio, like a description
    // somebody wrote.
    const alt = String(cover.alt || '').trim()
    if (alt) document.coverImage.alt = alt
  }

  return {
    document,
    coverMissing: !cover?.assetId,
    coverAltMissing,
  }
}

/**
 * Has a human touched this draft since the run wrote it?
 *
 * Sanity stamps a new `_rev` on every write, so comparing the revision the run
 * recorded against the one the document carries now answers it exactly — no
 * content diffing, no heuristics about what "an edit" is.
 *
 * Unknown means yes. A draft whose provenance we cannot establish is treated
 * as somebody's work, because the cost of being wrong is asymmetric: a refused
 * regeneration is an inconvenience, an overwritten edit is lost writing.
 */
export function isHumanEdited(existingDraft, recordedRev) {
  if (!existingDraft) return false
  if (typeof recordedRev !== 'string' || recordedRev === '') return true
  return existingDraft._rev !== recordedRev
}
