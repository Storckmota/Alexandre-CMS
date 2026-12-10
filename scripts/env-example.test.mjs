import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

/**
 * `.env.example` is committed, so anything typed into it is published.
 *
 * The realistic accident is not malice: it is someone filling in the template
 * while getting the Studio running, and committing it without noticing. This
 * fails the build if a value ever appears next to a variable name.
 */

const source = await readFile(new URL('../.env.example', import.meta.url), 'utf8')

/** Values that are not secrets and are useful as defaults in the template. */
const ALLOWED_VALUES = {
  SANITY_STUDIO_DATASET: 'production',
  SANITY_STUDIO_MODE: 'client',
  SANITY_DATASET: 'production',
}

/** Every `NAME=value` assignment in the file, comments excluded. */
const assignments = source
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => {
    const index = line.indexOf('=')
    return {name: line.slice(0, index), value: line.slice(index + 1).trim()}
  })

test('the template holds variable names, not values', () => {
  assert.ok(assignments.length > 0, 'expected .env.example to declare variables')

  for (const {name, value} of assignments) {
    if (value === '') continue
    assert.equal(
      value,
      ALLOWED_VALUES[name],
      `${name} has a value in .env.example. Only non-secret defaults may appear there; put real values in .env, which is git-ignored.`,
    )
  }
})

test('no token-shaped variable carries a browser-public prefix', () => {
  // SANITY_STUDIO_* is compiled into the Studio bundle and VITE_* into the
  // site bundle. A token with either prefix is a published token.
  const secretish = /(TOKEN|SECRET|KEY|PASSWORD|HOOK)$/
  for (const {name} of assignments) {
    if (name.startsWith('SANITY_STUDIO_') || name.startsWith('VITE_')) {
      assert.doesNotMatch(
        name,
        secretish,
        `${name} looks like a credential but carries a prefix that is inlined into a public bundle`,
      )
    }
  }
})

test('every variable the Studio config reads is documented in the template', () => {
  const declared = new Set(assignments.map((entry) => entry.name))
  for (const required of [
    'SANITY_STUDIO_PROJECT_ID',
    'SANITY_STUDIO_DATASET',
    'SANITY_STUDIO_MODE',
    'SANITY_STUDIO_ENABLE_VISION',
  ]) {
    assert.ok(declared.has(required), `${required} is read by the Studio but missing from .env.example`)
  }
})

test('the server-only automatic publication switch is documented without a public prefix', () => {
  const declared = new Set(assignments.map((entry) => entry.name))
  assert.ok(declared.has('ARTICLE_AUTO_PUBLISH'))
  assert.ok(![...declared].some((name) => name === 'SANITY_STUDIO_ARTICLE_AUTO_PUBLISH'))
})
