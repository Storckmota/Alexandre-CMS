import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

const source = await readFile(new URL('./IngestionTool.tsx', import.meta.url), 'utf8')
const history = await readFile(new URL('./useIngestions.ts', import.meta.url), 'utf8')
const navbar = await readFile(new URL('../ClientNavbar.tsx', import.meta.url), 'utf8')

test('draft and job-detail intents require the admin capability', () => {
  assert.match(source, /showAdminLinks && row\.articleId/)
  assert.match(source, /showAdminLinks \? \([\s\S]{0,300}type: 'articleIngestion'/)
  assert.match(source, /tool\.options\?\.mode === 'admin'/)
})

test('attempt counts stay out of the client surface', () => {
  assert.match(source, /showAdminLinks && typeof row\.attempts/)
})

test('the client navbar has account logout but no document controls', () => {
  assert.match(navbar, /<summary[\s\S]{0,220}>[\s\S]{0,40}Account/)
  assert.match(navbar, /workspace\.auth\.logout/)
  assert.doesNotMatch(navbar, /SearchButton|CreateButton|renderDefault/)
})

test('recent jobs still refresh initially, live, and manually', () => {
  assert.match(history, /refresh\(\)/)
  assert.match(history, /\.listen<IngestionRow>/)
  assert.match(history, /next: \(\) => \{[\s\S]{0,80}refresh\(\)/)
  assert.match(source, /text="Refresh" onClick=\{refresh\}/)
})

test('errors are announced without rendering raw provider messages', () => {
  assert.doesNotMatch(source, /\{row\.lastError\.message\}/)
  assert.match(source, /role="alert"/)
  assert.match(source, /aria-live="polite"/)
})
