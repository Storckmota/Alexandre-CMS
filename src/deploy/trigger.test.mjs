import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DeployHookError,
  explainSkip,
  isValidDeployHookUrl,
  shouldTriggerDeploy,
  triggerDeploy,
} from './trigger.mjs'

const HOOK = 'https://api.vercel.com/v1/integrations/deploy/prj_abc/xyz123'

function recordingFetch({status = 200} = {}) {
  const calls = []
  const impl = async (url, options) => {
    calls.push({url, options})
    return new Response('{}', {status})
  }
  impl.calls = calls
  return impl
}

test('publishing diagnostics validate the hook shape without calling it', () => {
  assert.equal(isValidDeployHookUrl(HOOK), true)
  assert.equal(isValidDeployHookUrl('https://example.com/v1/integrations/deploy/example'), false)
  assert.equal(isValidDeployHookUrl('not a url'), false)
  assert.equal(isValidDeployHookUrl(''), false)
})

// --------------------------------------------------------------- the verdict

test('publishing an article triggers a rebuild', () => {
  assert.equal(shouldTriggerDeploy({_id: 'article.ingestion.tr-abc', _type: 'article'}), true)
  assert.equal(shouldTriggerDeploy({_id: 'someRandomId', _type: 'article'}), true)
})

test('saving a draft does not', () => {
  // This is the one that matters most. An editor saves every few seconds.
  assert.equal(
    shouldTriggerDeploy({_id: 'drafts.article.ingestion.tr-abc', _type: 'article'}),
    false,
  )
  assert.match(explainSkip({_id: 'drafts.x', _type: 'article'}), /only shows published/)
})

test('a draft never deploys before either publication path completes', () => {
  assert.equal(
    shouldTriggerDeploy({_id: 'drafts.article.social.instagram.17912345678901234', _type: 'article'}),
    false,
  )
})

test('nothing else on the dataset triggers a build', () => {
  for (const type of ['socialPost', 'articleIngestion', 'sanity.imageAsset', undefined]) {
    assert.equal(shouldTriggerDeploy({_id: 'x', _type: type}), false, String(type))
  }
  assert.match(explainSkip({_id: 'x', _type: 'socialPost'}), /does not appear on the site/)
})

test('an event with no document id is refused', () => {
  assert.equal(shouldTriggerDeploy({}), false)
  assert.equal(shouldTriggerDeploy(null), false)
  assert.match(explainSkip({}), /no document id/)
})

test('the id may also arrive as documentId, as webhooks send it', () => {
  assert.equal(shouldTriggerDeploy({documentId: 'article.x', _type: 'article'}), true)
})

// ------------------------------------------------------------------- the call

test('a deploy is a POST to the hook', async () => {
  const impl = recordingFetch()
  const result = await triggerDeploy({hookUrl: HOOK, reason: 'article published', fetchImpl: impl})

  assert.deepEqual(result, {triggered: true})
  assert.equal(impl.calls[0].url, HOOK)
  assert.equal(impl.calls[0].options.method, 'POST')
})

test('an unconfigured hook is a warning, not a failure', async () => {
  // The article is published either way. Failing here would report a problem
  // with the publish that does not exist.
  const impl = recordingFetch()
  const result = await triggerDeploy({hookUrl: undefined, fetchImpl: impl})

  assert.deepEqual(result, {triggered: false, reason: 'not-configured'})
  assert.equal(impl.calls.length, 0)
})

test('a hook pointing anywhere but Vercel is refused', async () => {
  const impl = recordingFetch()
  for (const bad of [
    'https://evil.example/deploy',
    'http://api.vercel.com/deploy',
    'not a url',
  ]) {
    await assert.rejects(
      () => triggerDeploy({hookUrl: bad, fetchImpl: impl}),
      DeployHookError,
      bad,
    )
  }
  assert.equal(impl.calls.length, 0)
})

test('a rejected hook reports its status and never its URL', async () => {
  await assert.rejects(
    () => triggerDeploy({hookUrl: HOOK, fetchImpl: recordingFetch({status: 403})}),
    (error) => {
      assert.equal(error.status, 403)
      assert.doesNotMatch(error.message, /vercel|xyz123|prj_abc/i)
      return true
    },
  )
})
