import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

const source = await readFile(new URL('./theme.ts', import.meta.url), 'utf8')

test('the Studio theme uses the modern themer API and brand anchors', () => {
  assert.match(source, /import \{buildTheme\} from '@sanity\/themer'/)
  assert.doesNotMatch(source, /buildLegacyTheme/)
  for (const color of ['#f5f6f3', '#191d1a', '#0b4a32', '#10291f']) {
    assert.match(source, new RegExp(color))
  }
})
