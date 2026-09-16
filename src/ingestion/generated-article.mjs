/**
 * The shape the model must return, and the check that it did.
 *
 * Two layers, on purpose:
 *
 *   ARTICLE_JSON_SCHEMA is sent to the API as a Structured Output schema, so
 *   the model is constrained rather than asked nicely. It is deliberately flat
 *   and small — no nested unions, no Portable Text — because a constrained
 *   format the model can satisfy is worth more than an expressive one it
 *   cannot.
 *
 *   validateGeneratedArticle checks the response anyway. Structured Outputs
 *   guarantee the JSON parses and matches the schema; they guarantee nothing
 *   about a title being 400 characters, an empty section list, or a category
 *   that is spelled right but does not exist. Those are the failures that
 *   would otherwise surface as a draft Sanity refuses to save, hours later.
 *
 * A response that fails this check produces NO article at all. There is no
 * partial write path: see pipeline.mjs, where generation completes fully
 * before anything is written.
 */

import {ARTICLE_CATEGORY_VALUES} from '../content/categories.mjs'
import {IngestionError, STAGE} from './errors.mjs'
import {SECTION_TYPES} from './portable-text.mjs'

/** Limits taken from schemaTypes/article.ts, so a valid response is a savable article. */
export const LIMITS = Object.freeze({
  title: 120,
  kicker: 48,
  excerpt: 240,
  seoTitle: 60,
  seoDescription: 160,
  slugBase: 96,
  sections: 120,
  listItems: 30,
})

/** Section kinds that carry one run of text. */
const TEXT_SECTIONS = Object.freeze(['paragraph', 'h2', 'h3', 'blockquote'])
/** Section kinds that carry a list of items. */
const LIST_SECTIONS = Object.freeze(['bulletList', 'numberedList'])

/**
 * The Structured Output schema.
 *
 * Written to the strict dialect: every property is required and
 * `additionalProperties` is false everywhere. Fields that are genuinely
 * optional are typed as nullable rather than omitted, which is how strict mode
 * expresses "may be absent".
 */
export const ARTICLE_JSON_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: [
    'title',
    'slugBase',
    'kicker',
    'excerpt',
    'category',
    'seoTitle',
    'seoDescription',
    'sections',
    'factualWarnings',
    'editorialWarnings',
  ],
  properties: {
    title: {type: 'string', description: 'The headline. Editorial, never sensational.'},
    slugBase: {
      type: 'string',
      description: 'Lowercase words separated by hyphens, derived from the title.',
    },
    kicker: {
      type: ['string', 'null'],
      description: 'A short label above the headline, or null.',
    },
    excerpt: {
      type: 'string',
      description: 'One or two sentences, used wherever the article is listed.',
    },
    category: {type: 'string', enum: [...ARTICLE_CATEGORY_VALUES]},
    seoTitle: {type: ['string', 'null']},
    seoDescription: {type: ['string', 'null']},
    sections: {
      type: 'array',
      description: 'The article body, in order.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'text', 'items'],
        properties: {
          type: {type: 'string', enum: [...SECTION_TYPES]},
          text: {
            type: ['string', 'null'],
            description: 'The text, for paragraph, h2, h3 and blockquote. Null for lists.',
          },
          items: {
            type: ['array', 'null'],
            items: {type: 'string'},
            description: 'The entries, for bulletList and numberedList. Null otherwise.',
          },
        },
      },
    },
    factualWarnings: {
      type: 'array',
      items: {type: 'string'},
      description:
        'Anything in the source that was ambiguous, unverifiable, or left out because it could not be stated safely.',
    },
    editorialWarnings: {
      type: 'array',
      items: {type: 'string'},
      description: 'Anything about tone, structure or completeness a human should look at.',
    },
  },
})

/** The name the schema is registered under in the request. */
export const ARTICLE_SCHEMA_NAME = 'aringleb_article_draft'

function refuse(reason) {
  throw new IngestionError('generation_invalid_output', {
    stage: STAGE.GENERATION,
    // The reason is technical detail for the server log. The editor sees the
    // fixed sentence attached to the code, never this.
    detail: `structured output rejected: ${reason}`,
  })
}

function requireString(value, field, {max, min = 1} = {}) {
  if (typeof value !== 'string') refuse(`${field} is not a string`)
  const trimmed = value.trim()
  if (trimmed.length < min) refuse(`${field} is empty`)
  if (max && trimmed.length > max) refuse(`${field} is longer than ${max} characters`)
  return trimmed
}

function optionalString(value, field, {max} = {}) {
  if (value == null) return null
  if (typeof value !== 'string') refuse(`${field} is not a string`)
  const trimmed = value.trim()
  if (trimmed === '') return null
  if (max && trimmed.length > max) refuse(`${field} is longer than ${max} characters`)
  return trimmed
}

function stringList(value, field) {
  if (value == null) return []
  if (!Array.isArray(value)) refuse(`${field} is not an array`)
  return value
    .map((entry) => (typeof entry === 'string' ? entry.trim() : refuse(`${field} holds a non-string`)))
    .filter((entry) => entry !== '')
}

/**
 * Anything the model returned -> a validated, normalised article, or a refusal.
 *
 * Normalisation is part of the contract: callers downstream can rely on
 * `kicker` being a non-empty string or null, on `sections` holding only usable
 * entries, and on every string being trimmed.
 */
export function validateGeneratedArticle(value) {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    refuse('response is not an object')
  }

  const title = requireString(value.title, 'title', {max: LIMITS.title})
  const slugBase = requireString(value.slugBase, 'slugBase', {max: LIMITS.slugBase})
  const excerpt = requireString(value.excerpt, 'excerpt', {max: LIMITS.excerpt})

  const category = value.category
  if (!ARTICLE_CATEGORY_VALUES.includes(category)) {
    refuse(`category ${JSON.stringify(category)} is not in the taxonomy`)
  }

  if (!Array.isArray(value.sections)) refuse('sections is not an array')
  if (value.sections.length === 0) refuse('sections is empty')
  if (value.sections.length > LIMITS.sections) refuse('sections is implausibly long')

  const sections = []
  for (const [index, raw] of value.sections.entries()) {
    const type = raw?.type
    if (!SECTION_TYPES.includes(type)) refuse(`section ${index} has type ${JSON.stringify(type)}`)

    if (TEXT_SECTIONS.includes(type)) {
      const text = typeof raw.text === 'string' ? raw.text.trim() : ''
      // A blank paragraph is dropped rather than refused: it is a stray, not a
      // sign that the response is untrustworthy.
      if (text === '') continue
      sections.push({type, text})
      continue
    }

    if (LIST_SECTIONS.includes(type)) {
      if (raw.items != null && !Array.isArray(raw.items)) refuse(`section ${index} items is not an array`)
      const items = stringList(raw.items, `section ${index} items`).slice(0, LIMITS.listItems)
      if (items.length === 0) continue
      sections.push({type, items})
    }
  }

  if (sections.length === 0) refuse('every section was empty')

  // An article that is nothing but headings is not an article.
  const hasProse = sections.some(
    (section) => section.type === 'paragraph' || LIST_SECTIONS.includes(section.type),
  )
  if (!hasProse) refuse('the body has no paragraphs or lists')

  return {
    title,
    slugBase,
    kicker: optionalString(value.kicker, 'kicker', {max: LIMITS.kicker}),
    excerpt,
    category,
    seoTitle: optionalString(value.seoTitle, 'seoTitle', {max: LIMITS.seoTitle}),
    seoDescription: optionalString(value.seoDescription, 'seoDescription', {
      max: LIMITS.seoDescription,
    }),
    sections,
    factualWarnings: stringList(value.factualWarnings, 'factualWarnings'),
    editorialWarnings: stringList(value.editorialWarnings, 'editorialWarnings'),
  }
}

/** The warnings, in the shape the job document stores them. */
export function warningsOf(generated) {
  return [
    ...generated.factualWarnings.map((message, index) => ({
      _key: `f${index}`,
      kind: 'factual',
      message,
    })),
    ...generated.editorialWarnings.map((message, index) => ({
      _key: `e${index}`,
      kind: 'editorial',
      message,
    })),
  ]
}
