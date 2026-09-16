import assert from 'node:assert/strict'
import test from 'node:test'

import {ARTICLE_CATEGORY_VALUES} from '../content/categories.mjs'
import {generatedArticle} from './fixtures.mjs'
import {
  ARTICLE_JSON_SCHEMA,
  LIMITS,
  validateGeneratedArticle,
  warningsOf,
} from './generated-article.mjs'
import {SECTION_TYPES} from './portable-text.mjs'

// ------------------------------------------------------------------ schema

test('the schema is strict everywhere, as Structured Outputs requires', () => {
  const visit = (node, path) => {
    if (node?.type === 'object') {
      assert.equal(node.additionalProperties, false, `${path} allows extra properties`)
      assert.deepEqual(
        [...(node.required ?? [])].sort(),
        Object.keys(node.properties ?? {}).sort(),
        `${path} does not require every property`,
      )
      for (const [name, child] of Object.entries(node.properties ?? {})) visit(child, `${path}.${name}`)
    }
    if (node?.items) visit(node.items, `${path}[]`)
  }
  visit(ARTICLE_JSON_SCHEMA, 'root')
})

test('the schema offers exactly the categories and section types we can store', () => {
  assert.deepEqual(ARTICLE_JSON_SCHEMA.properties.category.enum, [...ARTICLE_CATEGORY_VALUES])
  assert.deepEqual(ARTICLE_JSON_SCHEMA.properties.sections.items.properties.type.enum, [
    ...SECTION_TYPES,
  ])
})

test('the schema never asks for Portable Text', () => {
  const text = JSON.stringify(ARTICLE_JSON_SCHEMA)
  for (const leak of ['_key', '_type', 'markDefs', 'children', 'portable']) {
    assert.doesNotMatch(text, new RegExp(leak, 'i'), `the model must not be asked for ${leak}`)
  }
})

// --------------------------------------------------------------- validation

test('a good response is accepted and normalised', () => {
  const result = validateGeneratedArticle(generatedArticle())
  assert.equal(result.title, 'The maintenance is the product')
  assert.equal(result.category, 'market')
  assert.equal(result.seoTitle, null, 'an absent optional becomes null, not undefined')
  assert.deepEqual(result.sections[3], {
    type: 'bulletList',
    items: ['Elevators', 'Water intrusion', 'The reserve study'],
  })
})

test('strings are trimmed and empty optionals become null', () => {
  const result = validateGeneratedArticle(
    generatedArticle({title: '  Spaced out  ', kicker: '   ', seoDescription: ' A description '}),
  )
  assert.equal(result.title, 'Spaced out')
  assert.equal(result.kicker, null)
  assert.equal(result.seoDescription, 'A description')
})

test('a response that is not an object is refused', () => {
  for (const bad of [null, undefined, 'a string', 42, []]) {
    assert.throws(() => validateGeneratedArticle(bad), /generation_invalid_output|not usable/)
  }
})

test('a missing or empty required field is refused', () => {
  for (const field of ['title', 'slugBase', 'excerpt']) {
    assert.throws(
      () => validateGeneratedArticle(generatedArticle({[field]: ''})),
      (error) => error.code === 'generation_invalid_output',
      field,
    )
    assert.throws(
      () => validateGeneratedArticle(generatedArticle({[field]: undefined})),
      (error) => error.code === 'generation_invalid_output',
      field,
    )
  }
})

test('a field longer than the article schema allows is refused, not truncated', () => {
  // Truncating would produce an article whose title stops mid-word. Refusing
  // produces one clear failure and no draft.
  assert.throws(
    () => validateGeneratedArticle(generatedArticle({title: 'x'.repeat(LIMITS.title + 1)})),
    /generation_invalid_output|not usable/,
  )
  assert.throws(
    () => validateGeneratedArticle(generatedArticle({excerpt: 'x'.repeat(LIMITS.excerpt + 1)})),
    /generation_invalid_output|not usable/,
  )
})

test('a category outside the taxonomy is refused', () => {
  assert.throws(
    () => validateGeneratedArticle(generatedArticle({category: 'lifestyle'})),
    /generation_invalid_output|not usable/,
  )
})

test('an unknown section type is refused', () => {
  assert.throws(
    () =>
      validateGeneratedArticle(
        generatedArticle({sections: [{type: 'table', text: 'x', items: null}]}),
      ),
    /generation_invalid_output|not usable/,
  )
})

test('a body with no prose is refused', () => {
  // Headings alone are an outline, not an article.
  assert.throws(
    () =>
      validateGeneratedArticle(
        generatedArticle({
          sections: [
            {type: 'h2', text: 'One', items: null},
            {type: 'h3', text: 'Two', items: null},
          ],
        }),
      ),
    /generation_invalid_output|not usable/,
  )
})

test('an empty body is refused', () => {
  assert.throws(() => validateGeneratedArticle(generatedArticle({sections: []})), /not usable/)
  assert.throws(
    () =>
      validateGeneratedArticle(
        generatedArticle({sections: [{type: 'paragraph', text: '  ', items: null}]}),
      ),
    /not usable/,
  )
})

test('a refusal carries a code that says retrying will not help', () => {
  assert.throws(
    () => validateGeneratedArticle({}),
    (error) => {
      assert.equal(error.code, 'generation_invalid_output')
      assert.equal(error.retryable, false)
      assert.equal(error.stage, 'generation')
      // The detail is for the log. The editor sees the catalogue sentence.
      assert.match(error.detail, /structured output rejected/)
      return true
    },
  )
})

test('warnings are carried through, keyed and labelled', () => {
  const result = validateGeneratedArticle(
    generatedArticle({
      factualWarnings: ['A number was inaudible and was left out.', '  '],
      editorialWarnings: ['The ending trails off.'],
    }),
  )

  const warnings = warningsOf(result)
  assert.equal(warnings.length, 2, 'a blank warning is not a warning')
  assert.deepEqual(warnings[0], {
    _key: 'f0',
    kind: 'factual',
    message: 'A number was inaudible and was left out.',
  })
  assert.equal(warnings[1].kind, 'editorial')
  assert.equal(new Set(warnings.map((w) => w._key)).size, warnings.length)
})
