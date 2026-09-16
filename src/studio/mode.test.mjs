import assert from 'node:assert/strict'
import test from 'node:test'

import {resolveStudioMode, toolNamesForMode, toolsForMode} from './mode.mjs'

test('an absent Studio mode defaults to client', () => {
  assert.equal(resolveStudioMode(undefined), 'client')
  assert.equal(resolveStudioMode(''), 'client')
})

test('client and admin are accepted explicitly', () => {
  assert.equal(resolveStudioMode('client'), 'client')
  assert.equal(resolveStudioMode('admin'), 'admin')
})

test('an unknown Studio mode fails clearly', () => {
  assert.throws(() => resolveStudioMode('editor'), /Invalid SANITY_STUDIO_MODE.*client.*admin/)
})

test('client exposes ingestion only', () => {
  const tools = [{name: 'structure'}, {name: 'vision'}, {name: 'ingestion'}]
  assert.deepEqual(toolsForMode(tools, 'client', true).map(({name}) => name), ['ingestion'])
  assert.deepEqual(toolNamesForMode('client', true), ['ingestion'])
})

test('admin starts with ingestion, includes structure, and gates Vision', () => {
  assert.deepEqual(toolNamesForMode('admin', false), ['ingestion', 'structure'])
  assert.deepEqual(toolNamesForMode('admin', true), ['ingestion', 'structure', 'vision'])
})
