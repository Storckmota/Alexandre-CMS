import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

const config=await readFile(new URL('../../sanity.config.ts',import.meta.url),'utf8')
const layout=await readFile(new URL('./ClientLayout.tsx',import.meta.url),'utf8')
const tool=await readFile(new URL('./ingestion/IngestionTool.tsx',import.meta.url),'utf8')

test('client mode forces the public light scheme and disables announcements',()=>{
  assert.match(layout,/ThemeProvider scheme="light"/)
  assert.match(config,/announcements: \{enabled: studioMode !== STUDIO_MODES\.CLIENT\}/)
})
test('client opens on ingestion and has no administrative tools',()=>{
  assert.match(config,/articleIngestionTool/)
  assert.match(config,/studioMode === STUDIO_MODES\.ADMIN[\s\S]*structureTool/)
})
test('form exposes keyboard focus, responsive breakpoints and view-only guard',()=>{
  assert.match(tool,/:focus-visible/)
  assert.match(tool,/@media\(min-width:42rem\)/)
  assert.match(tool,/@media\(min-width:64rem\)/)
  assert.match(tool,/FormFieldset disabled=\{!canWrite\}/)
  assert.match(tool,/view-only access/)
  assert.match(tool,/prefers-reduced-motion: reduce/)
})
