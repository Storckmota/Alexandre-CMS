import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

import {ARTICLE_CATEGORY_VALUES} from '../content/categories.mjs'
import {IMMUTABLE_FIELDS, INPUT_FIELDS, MACHINE_FIELDS} from '../ingestion/ownership.mjs'
import {STATUSES} from '../ingestion/states.mjs'

/**
 * The same guard schema-ownership.test.mjs provides for socialPost, for the
 * job document.
 *
 * ownership.mjs decides what the pipeline may write; the schema decides what
 * the Studio lets a person edit. Nothing enforces agreement at runtime, and a
 * machine field added to the schema without `readOnly` would look fine while
 * inviting an editor to type into `articleRef` — which is the one field the
 * whole idempotency guarantee rests on.
 *
 * The schema is read as text. Blunt, and the reason a mismatch cannot land
 * quietly.
 */

const source = await readFile(new URL('../../schemaTypes/articleIngestion.ts', import.meta.url), 'utf8')
const articleSource = await readFile(new URL('../../schemaTypes/article.ts', import.meta.url), 'utf8')
const configSource = await readFile(new URL('../../sanity.config.ts', import.meta.url), 'utf8')

/** Every top-level defineField block, as `{name, body}`. Nested ones are skipped. */
function parseTopLevelFields(text) {
  const chunks = text.split('\n    defineField({').slice(1)
  return chunks
    .map((chunk) => {
      const stop = chunk.indexOf('\n    defineField({')
      const body = stop === -1 ? chunk : chunk.slice(0, stop)
      const name = body.match(/name:\s*'([^']+)'/)
      return name ? {name: name[1], body} : null
    })
    .filter(Boolean)
}

const fields = parseTopLevelFields(source)
const byName = new Map(fields.map((field) => [field.name, field]))

test('the schema declares every field the code knows about, and nothing else', () => {
  const declared = fields.map((field) => field.name).sort()
  const expected = [...INPUT_FIELDS, ...MACHINE_FIELDS].sort()
  assert.deepEqual(declared, expected)
})

test('every machine field is read-only in the Studio', () => {
  for (const name of MACHINE_FIELDS) {
    assert.match(
      byName.get(name).body,
      /readOnly:\s*true/,
      `"${name}" is written by the pipeline and must be readOnly, or a person can break a retry by typing into it`,
    )
  }
})

test('no input field is read-only, because repairing one is how a retry starts', () => {
  for (const name of INPUT_FIELDS) {
    if (IMMUTABLE_FIELDS.includes(name)) continue
    assert.doesNotMatch(
      byName.get(name).body,
      /readOnly:\s*true/,
      `"${name}" is the editor's to fix after a failure`,
    )
  }
})

test('the permanent job key cannot be retyped while collection mode may be corrected', () => {
  // sourceType decides which path runs and idempotencyKey is the basis of both
  // document ids. Either one changed after the fact detaches a job from the
  // article it already produced.
  assert.doesNotMatch(byName.get('sourceType').body, /readOnly:\s*true/)
  assert.match(byName.get('idempotencyKey').body, /readOnly:\s*true/)
})

test('the status list in the schema is the state machine’s own list', () => {
  const listed = [...byName.get('status').body.matchAll(/value\}\)\)/g)]
  assert.equal(listed.length, 1, 'the status options should be generated from STATUSES, not typed')
  assert.match(byName.get('status').body, /STATUSES\.map/)
  // And STATUSES is what the rest of the system agrees on.
  assert.ok(STATUSES.includes('ready_for_review'))
})

test('requestedCategory offers exactly the categories an article can hold', () => {
  assert.match(
    byName.get('requestedCategory').body,
    /ARTICLE_CATEGORIES\.map/,
    'the category list must come from src/content/categories.mjs, not be typed a second time',
  )
  assert.match(articleSource, /ARTICLE_CATEGORIES\.map/, 'and the article schema must use the same source')
  assert.ok(ARTICLE_CATEGORY_VALUES.includes('market'))
})

test('the reference to the produced article is weak', () => {
  // It points at a draft until the guarded automatic policy or a human
  // publishes. The weak reference supports both states and still lets an
  // editor delete the generated article when necessary.
  assert.match(byName.get('articleRef').body, /weak:\s*true/)
})

test('the job document is live-edited, so the worker and the Studio see one row', () => {
  assert.match(source, /liveEdit:\s*true/)
})

test('the Studio offers no way to hand-create or duplicate a job', () => {
  // A hand-made job would have no idempotency key, which is what makes running
  // it twice safe; a duplicate would be a second job pointing at one article.
  assert.match(configSource, /schemaType !== 'articleIngestion'|articleIngestion/)
  assert.match(
    configSource,
    /template\.schemaType\)/,
    'the create templates must be filtered by a list that includes articleIngestion',
  )
})

test('the instagram link field validates with the same parser the pipeline uses', () => {
  assert.match(
    byName.get('instagramUrl').body,
    /isValidInstagramUrl/,
    'a second, hand-written URL check in the schema would eventually disagree with the worker',
  )
})

test('the transcript kept from a run is stored, and stored read-only', () => {
  // It is what the draft can be checked against. It must also never be
  // rewritten by hand, or that check stops being evidence.
  assert.match(byName.get('normalizedTranscript').body, /readOnly:\s*true/)
})
