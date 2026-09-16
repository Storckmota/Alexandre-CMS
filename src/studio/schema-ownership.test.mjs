import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

import {EDITORIAL_FIELDS, MACHINE_FIELDS} from '../social/field-ownership.mjs'

/**
 * A guard between the code and the Studio.
 *
 * field-ownership.mjs decides what the sync may write; the schema decides what
 * the Studio lets a human edit. Those two have to agree, and nothing enforces
 * that at runtime — a new machine field added to the schema without `readOnly`
 * would look fine and quietly invite an editor to type into a value the next
 * sync overwrites.
 *
 * So the schema is read as text and checked. It is a blunt instrument, and it
 * is the reason a mismatch cannot be introduced silently.
 */

const socialPostSource = await readFile(
  new URL('../../schemaTypes/socialPost.ts', import.meta.url),
  'utf8',
)
const configSource = await readFile(new URL('../../sanity.config.ts', import.meta.url), 'utf8')

/** Every top-level defineField block, as `{name, body}`. */
function parseFields(source) {
  return source
    .split('defineField({')
    .slice(1)
    .map((chunk) => {
      const name = chunk.match(/name:\s*'([^']+)'/)
      return name ? {name: name[1], body: chunk} : null
    })
    .filter(Boolean)
}

const fields = parseFields(socialPostSource)
const inGroup = (group) =>
  fields.filter((field) => new RegExp(`group:\\s*'${group}'`).test(field.body))

test('the schema declares exactly the machine fields the sync owns', () => {
  const names = inGroup('machine').map((field) => field.name)
  assert.deepEqual(names.sort(), [...MACHINE_FIELDS].sort())
})

test('the schema declares exactly the editorial fields a human owns', () => {
  const names = inGroup('editorial').map((field) => field.name)
  assert.deepEqual(names.sort(), [...EDITORIAL_FIELDS].sort())
})

test('every machine field is read-only in the Studio', () => {
  for (const field of inGroup('machine')) {
    assert.match(
      field.body,
      /readOnly:\s*true/,
      `"${field.name}" is written by the sync and must be readOnly in the Studio`,
    )
  }
})

test('no editorial field is read-only', () => {
  for (const field of inGroup('editorial')) {
    assert.doesNotMatch(
      field.body,
      /readOnly:\s*true/,
      `"${field.name}" belongs to a human and must stay editable`,
    )
  }
})

test('socialPost does NOT use liveEdit', () => {
  // Curation follows the normal edit -> draft -> Publish flow, like an article.
  // liveEdit would take that away. The stale-draft problem it used to solve is
  // handled in the sync instead, which patches the draft's machine fields
  // alongside the published document (src/social/sync-plan.mjs).
  assert.doesNotMatch(socialPostSource, /liveEdit/)
})

test('archived tells the editor, in the Studio, that the sync never sets it', () => {
  // Wording is free to change; the promise it makes to the editor is not.
  const archived = fields.find((field) => field.name === 'archived')
  assert.ok(archived, 'the archived field must exist')
  assert.match(archived.body, /the sync never/i)
})

test('the Studio offers no way to hand-create or duplicate a social post', () => {
  // Both would produce a document that violates one-document-per-externalId.
  //
  // The config now applies this to a list of types rather than to one name —
  // articleIngestion needs the same protection, for the same structural reason
  // — so the check follows the list: socialPost must be in it, and the
  // templates filter must be driven by it.
  assert.match(configSource, /const MACHINE_CREATED_TYPES = \[[^\]]*'socialPost'/)
  assert.match(configSource, /templates:[\s\S]{0,200}MACHINE_CREATED_TYPES\.includes/)
  assert.match(configSource, /action\.action\s*!==\s*'duplicate'/)
})
