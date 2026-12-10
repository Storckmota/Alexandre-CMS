import {createClient} from '@sanity/client'
import {documentEventHandler} from '@sanity/functions'

import {
  explainSkip,
  isValidDeployHookUrl,
  shouldTriggerDeploy,
  triggerDeploy,
} from '../../src/deploy/trigger.mjs'
import {safeLogger} from '../../src/ingestion/redact.mjs'
import {claimDeployOnce} from '../../src/deploy/once.mjs'

/**
 * Publish -> the site rebuilds.
 *
 * The blueprint's filter already narrows this to published articles; the check
 * is repeated here because the two are maintained separately and a filter is
 * easy to widen by accident. A deploy costs a build minute and, more to the
 * point, a stream of unexplained deploys makes the deployment list useless as
 * a record of what actually changed.
 *
 * A failed hook is logged without its URL and also invalidates the sanitized
 * publishing diagnostic. The publication event has already happened at that
 * point, so the failure cannot honestly be described as a failed publish; the
 * client instead stops reporting Automation ready until an administrator
 * repairs and checks the connection.
 */
const PUBLISHING_DIAGNOSTIC_ID = 'integration.publishing'

export const handler = documentEventHandler<{_id: string; _type: string; _rev?: string; status?: string}>(async ({context, event}) => {
  const logger = safeLogger(console)
  const document = event.data
  const client = createClient({apiVersion: '2026-08-01', ...context.clientOptions, useCdn: false})

  if (document?._id === PUBLISHING_DIAGNOSTIC_ID && document.status === 'queued') {
    const current = await client.getDocument(PUBLISHING_DIAGNOSTIC_ID)
    if (!current?._rev || current.status !== 'queued') return
    const publishingConfigured = isValidDeployHookUrl(process.env.VERCEL_DEPLOY_HOOK)
    await client
      .patch(PUBLISHING_DIAGNOSTIC_ID)
      .ifRevisionId(current._rev)
      .set({
        status: publishingConfigured ? 'connected' : 'not_configured',
        publishingConfigured,
        checkedAt: new Date().toISOString(),
      })
      .commit()
    return
  }

  if (!shouldTriggerDeploy(document)) {
    logger.info(`no rebuild: ${explainSkip(document)}`)
    return
  }

  try {
    // Claim this exact publication revision before making the external call.
    // A duplicate delivery or concurrent invocation then becomes a no-op.
    const receipt = await claimDeployOnce(client, document)
    if (!receipt.claimed) {
      logger.info('site rebuild already requested for this publication')
      return
    }
    await triggerDeploy({
      hookUrl: process.env.VERCEL_DEPLOY_HOOK,
      reason: `article ${document._id}`,
      logger,
    })
    await client.patch(receipt.id).set({completedAt: new Date().toISOString()}).commit()
  } catch (error) {
    // The hook URL is a secret and never appears in this line; the error type
    // carries a status code and nothing else.
    logger.error('the site rebuild could not be started', error)
    try {
      await client.createIfNotExists({
        _id: PUBLISHING_DIAGNOSTIC_ID,
        _type: 'integrationStatus',
        status: 'unavailable',
      })
      await client
        .patch(PUBLISHING_DIAGNOSTIC_ID)
        .set({
          status: 'unavailable',
          publishingConfigured: false,
          checkedAt: new Date().toISOString(),
        })
        .commit()
    } catch {
      logger.error('publishing status could not be updated')
    }
  }
})
