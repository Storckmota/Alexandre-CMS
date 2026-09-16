/**
 * The article taxonomy, in one place.
 *
 * It moved out of schemaTypes/article.ts because three things now need it and
 * two of them cannot import a .ts file: the article schema, the ingestion
 * schema (whose `requestedCategory` must offer exactly the same values), and
 * the prompt, which tells the model which categories exist. A second copy of
 * this list would drift, and the drift would show up as a job that produces an
 * article Sanity refuses to save.
 *
 * Values are stable slugs, so renaming a label never rewrites stored data. To
 * remove a value already in use, migrate the affected documents first.
 *
 * The public naming of the editorial area is a separate question and is still
 * not encoded anywhere in this project.
 */

export const ARTICLE_CATEGORIES = Object.freeze([
  Object.freeze({title: 'Miami Market', value: 'market'}),
  Object.freeze({title: 'Hospitality & Operations', value: 'hospitality'}),
  Object.freeze({title: 'Investment & Visas', value: 'investment'}),
  Object.freeze({title: 'Notes', value: 'notes'}),
])

export const ARTICLE_CATEGORY_VALUES = Object.freeze(
  ARTICLE_CATEGORIES.map((category) => category.value),
)

/** The value used when nobody chose one. */
export const DEFAULT_ARTICLE_CATEGORY = 'market'

export function isArticleCategory(value) {
  return ARTICLE_CATEGORY_VALUES.includes(value)
}
