import {ARTICLE_CATEGORY_VALUES} from '../content/categories.mjs'
import {isValidInstagramUrl} from './instagram-url.mjs'
import {portableTextToPlainText} from './portable-text.mjs'
import {describeMaterial} from './submission.mjs'
import {STATUS} from './states.mjs'

export function autoPublishEnabled(env = process.env) {
  return env.ARTICLE_AUTO_PUBLISH === 'true'
}

/** Schema-aligned validation for the exact fields automation writes. */
export function validateArticleForPublish(article) {
  const problems = []
  const text = (value) => typeof value === 'string' && value.trim() !== ''
  if (!text(article?.title) || article.title.trim().length > 120) problems.push('title')
  if (!text(article?.slug?.current) || article.slug.current.length > 96) problems.push('slug')
  if (!text(article?.excerpt) || article.excerpt.trim().length > 240) problems.push('excerpt')
  if (!text(portableTextToPlainText(article?.body))) problems.push('body')
  if (!ARTICLE_CATEGORY_VALUES.includes(article?.category)) problems.push('category')
  if (!/^[a-z]{2}(-[A-Za-z]{2,8})?$/.test(article?.outputLanguage ?? '')) problems.push('language')
  if (!article?.coverImage?.asset?._ref) problems.push('cover')
  if (!text(article?.coverImage?.alt) || article.coverImage.alt.trim().length > 160) problems.push('coverAlt')
  if (!text(article?.sourceUrl) || !isValidInstagramUrl(article.sourceUrl)) problems.push('source')
  if (!article?.ingestionRef?._ref) problems.push('ingestionRef')
  return {ok: problems.length === 0, problems}
}

export function decideAutoPublish({
  enabled,
  job,
  article,
  warnings = [],
  visualWarnings = job?.mediaAnalysis?.warnings ?? [],
  publishingReady = false,
}) {
  if (!enabled) {
    const missingCover = !article?.coverImage?.asset?._ref || !article?.coverImage?.alt?.trim()
    return {publish: false, status: missingCover ? STATUS.NEEDS_COVER : STATUS.READY_FOR_REVIEW, message: null, reason: 'disabled'}
  }

  const validation = validateArticleForPublish(article)
  const factualWarnings = warnings.filter((warning) => warning?.kind === 'factual')
  const editorialWarnings = warnings.filter((warning) => warning?.kind === 'editorial')
  const unresolvedVisualWarnings = visualWarnings.filter(
    (warning) => typeof warning === 'string' && warning.trim() !== '',
  )
  const sourceResolved = isValidInstagramUrl(job?.normalizedPermalink || job?.instagramUrl || '')
  const material = describeMaterial(job)
  const hasResolvedMaterial =
    material.enough ||
    (typeof job?.normalizedTranscript === 'string' && job.normalizedTranscript.trim().length >= 40) ||
    (typeof job?.sourceCaption === 'string' && job.sourceCaption.trim().length >= 240)

  if (!article?.coverImage?.asset?._ref) {
    return {
      publish: false,
      status: STATUS.NEEDS_COVER,
      reason: 'cover',
      message: 'Add a cover image before this article can be published.',
    }
  }
  if (!article?.coverImage?.alt?.trim()) {
    return {
      publish: false,
      status: STATUS.NEEDS_COVER,
      reason: 'coverAlt',
      message: 'Add alternative text for the cover image before this article can be published.',
    }
  }
  if (factualWarnings.length > 0) {
    return {
      publish: false,
      status: STATUS.NEEDS_ATTENTION,
      reason: 'factual-warnings',
      message: 'The article contains a factual detail that needs review before publishing.',
    }
  }
  if (editorialWarnings.length > 0) {
    return {
      publish: false,
      status: STATUS.NEEDS_ATTENTION,
      reason: 'editorial-warnings',
      message: 'The article includes an editorial point that needs review before publishing.',
    }
  }
  if (unresolvedVisualWarnings.length > 0) {
    return {
      publish: false,
      status: STATUS.NEEDS_ATTENTION,
      reason: 'visual-warnings',
      message: 'The cover image includes a detail that needs review before publishing.',
    }
  }
  if (!sourceResolved || !hasResolvedMaterial) {
    return {
      publish: false,
      status: STATUS.NEEDS_ATTENTION,
      reason: 'source',
      message: 'Add enough source material before this article can be published.',
    }
  }
  if (!validation.ok) {
    return {
      publish: false,
      status: STATUS.NEEDS_ATTENTION,
      reason: 'schema',
      message: 'Complete the required article fields before publishing.',
      problems: validation.problems,
    }
  }
  if (!publishingReady) {
    return {
      publish: false,
      status: STATUS.NEEDS_ATTENTION,
      reason: 'publishing-connection',
      message: 'Publishing is not connected yet. Ask the administrator to check automation.',
    }
  }
  return {publish: true, status: STATUS.PUBLISHED, message: null, reason: 'approved'}
}
