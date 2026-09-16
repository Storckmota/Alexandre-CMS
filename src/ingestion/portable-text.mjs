/**
 * The intermediate article format -> Portable Text.
 *
 * The model never writes Portable Text. It returns a small, flat list of
 * sections, and this converts that list into blocks — deterministically, in
 * code, with the keys generated here.
 *
 * That split is the point. Portable Text is an internal storage format with
 * `_key`s, `_type`s, mark definitions and span structure; asking a model to
 * emit it means asking it to be correct about something it has no reason to be
 * correct about, and then storing whatever it produced. Asking for "a
 * paragraph with this text" instead means the only thing that can be wrong is
 * the text, which is the thing a human reviews anyway.
 *
 * Two consequences worth stating:
 *
 *   - keys are derived from position, so running the same job twice produces
 *     byte-identical blocks. An unchanged draft is recognisable as unchanged.
 *   - the model is never asked for links, so a generated article has no mark
 *     definitions at all. `sanitizeHref` is here for the links a human adds
 *     later, and for the site's renderer, which shares this rule.
 */

/** Section kinds the model may return. Anything else is refused upstream. */
export const SECTION_TYPES = Object.freeze([
  'paragraph',
  'h2',
  'h3',
  'blockquote',
  'bulletList',
  'numberedList',
])

/** Portable Text style for each single-text section kind. */
const STYLE_BY_TYPE = Object.freeze({
  paragraph: 'normal',
  h2: 'h2',
  h3: 'h3',
  blockquote: 'blockquote',
})

/** List kind for each list section. */
const LIST_BY_TYPE = Object.freeze({
  bulletList: 'bullet',
  numberedList: 'number',
})

/**
 * URL schemes a link may use.
 *
 * The article schema allows these four; anything else — `javascript:`,
 * `data:`, `vbscript:` — is a script that runs in a reader's browser once the
 * site renders it. The site's renderer applies the same list, so a link that
 * somehow reached the dataset still cannot execute.
 */
const SAFE_SCHEMES = Object.freeze(['http:', 'https:', 'mailto:', 'tel:'])

/**
 * A safe href, or null.
 *
 * Null rather than a thrown error: a bad link in one paragraph should cost
 * that link, not the article.
 */
export function sanitizeHref(value) {
  if (typeof value !== 'string' || value.trim() === '') return null
  try {
    const url = new URL(value.trim())
    return SAFE_SCHEMES.includes(url.protocol) ? url.toString() : null
  } catch {
    return null
  }
}

/** Collapse the whitespace a transcript-derived sentence tends to carry. */
function normalizeText(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** One block, with its single span. Keys come from the block's position. */
function textBlock({key, style, text, listItem}) {
  const block = {
    _type: 'block',
    _key: key,
    style,
    markDefs: [],
    children: [{_type: 'span', _key: `${key}s0`, text, marks: []}],
  }
  if (listItem) {
    block.listItem = listItem
    block.level = 1
  }
  return block
}

/**
 * Sections -> an array of Portable Text blocks.
 *
 * Empty sections and empty list items are dropped rather than written as blank
 * blocks: a model that returns a stray empty string should not produce an
 * empty paragraph in a published article.
 *
 * @param {Array<{type: string, text?: string, items?: string[]}>} sections
 * @returns {Array<object>}
 */
export function sectionsToPortableText(sections) {
  if (!Array.isArray(sections)) throw new TypeError('sections must be an array')

  const blocks = []
  // A single counter across every block, so keys stay unique even though one
  // list section produces several blocks.
  let index = 0
  const nextKey = () => `b${index++}`

  for (const section of sections) {
    const type = section?.type

    if (Object.prototype.hasOwnProperty.call(STYLE_BY_TYPE, type)) {
      const text = normalizeText(section.text)
      if (text === '') continue
      blocks.push(textBlock({key: nextKey(), style: STYLE_BY_TYPE[type], text}))
      continue
    }

    if (Object.prototype.hasOwnProperty.call(LIST_BY_TYPE, type)) {
      const items = Array.isArray(section.items) ? section.items : []
      for (const item of items) {
        const text = normalizeText(item)
        if (text === '') continue
        blocks.push(
          textBlock({
            key: nextKey(),
            style: 'normal',
            text,
            listItem: LIST_BY_TYPE[type],
          }),
        )
      }
      continue
    }

    throw new TypeError(`unknown section type: ${JSON.stringify(type)}`)
  }

  return blocks
}

/** The plain text of a Portable Text body, for length checks and fingerprints. */
export function portableTextToPlainText(blocks) {
  if (!Array.isArray(blocks)) return ''
  return blocks
    .filter((block) => block?._type === 'block')
    .map((block) =>
      (block.children || [])
        .filter((child) => child?._type === 'span')
        .map((child) => child.text ?? '')
        .join(''),
    )
    .join('\n\n')
}
