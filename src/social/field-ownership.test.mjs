import assert from 'node:assert/strict'
import test from 'node:test'

import {
  EDITORIAL_DEFAULTS,
  EDITORIAL_FIELDS,
  IMMUTABLE_FIELDS,
  MACHINE_FIELDS,
  PATCHABLE_FIELDS,
  WRITE_ONCE_FIELDS,
  assertNoEditorialFields,
  pickMachineFields,
  pickPatchableFields,
} from './field-ownership.mjs'

test('no field is owned by both sides', () => {
  const overlap = MACHINE_FIELDS.filter((field) => EDITORIAL_FIELDS.includes(field))
  assert.deepEqual(overlap, [])
})

test('every editorial field has a default for creation', () => {
  assert.deepEqual(Object.keys(EDITORIAL_DEFAULTS).sort(), [...EDITORIAL_FIELDS].sort())
})

test('the ownership lists are frozen', () => {
  assert.throws(() => MACHINE_FIELDS.push('title'), TypeError)
  assert.throws(() => EDITORIAL_FIELDS.push('caption'), TypeError)
})

test('patchable fields exclude identity and write-once fields', () => {
  assert.deepEqual([...PATCHABLE_FIELDS], ['mediaType', 'caption', 'permalink', 'publishedAt'])
  for (const excluded of [...IMMUTABLE_FIELDS, ...WRITE_ONCE_FIELDS]) {
    assert.equal(PATCHABLE_FIELDS.includes(excluded), false, excluded)
  }
})

test('identity and write-once fields are still machine fields', () => {
  // They are set by the sync at creation; they are simply never updated after.
  for (const field of [...IMMUTABLE_FIELDS, ...WRITE_ONCE_FIELDS]) {
    assert.equal(MACHINE_FIELDS.includes(field), true, field)
  }
})

test('no editorial field is ever patchable', () => {
  for (const field of EDITORIAL_FIELDS) {
    assert.equal(PATCHABLE_FIELDS.includes(field), false, field)
  }
})

test('picking machine fields drops everything else', () => {
  const picked = pickMachineFields({
    platform: 'instagram',
    caption: 'hello',
    title: 'human',
    featured: true,
    somethingNewFromTheApi: 'unreviewed',
  })

  assert.deepEqual(picked, {platform: 'instagram', caption: 'hello'})
})

test('picking patchable fields drops editorial, identity and write-once alike', () => {
  const picked = pickPatchableFields({
    platform: 'instagram',
    externalId: '1',
    cover: {asset: {_ref: 'x'}},
    caption: 'hello',
    title: 'human',
    archived: true,
  })

  assert.deepEqual(picked, {caption: 'hello'})
})

test('picking from nothing yields nothing', () => {
  assert.deepEqual(pickMachineFields(null), {})
  assert.deepEqual(pickPatchableFields(undefined), {})
})

test('the assertion catches an editorial field arriving by another route', () => {
  assert.throws(() => assertNoEditorialFields({caption: 'ok', featured: true}), /featured/)
  assert.throws(() => assertNoEditorialFields({title: 'x'}), /title/)
  assert.doesNotThrow(() => assertNoEditorialFields({caption: 'ok'}))
  assert.doesNotThrow(() => assertNoEditorialFields({}))
})

test('the assertion names where the offending write came from', () => {
  assert.throws(() => assertNoEditorialFields({title: 'x'}, 'patch for social.instagram.1'), {
    message: /patch for social\.instagram\.1/,
  })
})

test('every editorial field is caught by the assertion, one by one', () => {
  for (const field of EDITORIAL_FIELDS) {
    assert.throws(
      () => assertNoEditorialFields({[field]: 'anything'}),
      new RegExp(field),
      `"${field}" must be refused`,
    )
  }
})

test('machine fields pass the assertion untouched', () => {
  for (const field of MACHINE_FIELDS) {
    assert.doesNotThrow(() => assertNoEditorialFields({[field]: 'anything'}), field)
  }
})
