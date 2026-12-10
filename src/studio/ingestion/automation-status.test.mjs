import assert from 'node:assert/strict'
import test from 'node:test'

import {automationMessage, isAutomationCheckStale} from './automation-status.mjs'

const now = Date.parse('2026-09-16T15:00:00.000Z')
const processing = {
  status: 'connected',
  checkedAt: '2026-09-16T14:59:00.000Z',
  processingServiceActive: true,
  articleGenerationConfigured: true,
  autoPublishEnabled: true,
}
const publishing = {publishingConfigured: true}

test('Automation ready requires every server-side capability', () => {
  assert.equal(automationMessage(processing, publishing, now).text, 'Automation ready')
  assert.equal(
    automationMessage({...processing, autoPublishEnabled: false}, publishing, now).text,
    'Publishing connection needs configuration',
  )
  assert.equal(
    automationMessage(processing, {publishingConfigured: false}, now).text,
    'Publishing connection needs configuration',
  )
})

test('a stale queued diagnostic reports an inactive processing service', () => {
  const queued = {...processing, status: 'queued', checkedAt: '2026-09-16T14:40:00.000Z'}
  assert.equal(isAutomationCheckStale(queued, now), true)
  assert.equal(automationMessage(queued, publishing, now).text, 'Processing service is not active')
})

test('missing providers are reported without revealing configuration values', () => {
  assert.equal(
    automationMessage({...processing, articleGenerationConfigured: false}, publishing, now).text,
    'Article generation needs configuration',
  )
  assert.equal(
    automationMessage({...processing, status: 'not_configured'}, publishing, now).text,
    'Instagram needs connection',
  )
})
