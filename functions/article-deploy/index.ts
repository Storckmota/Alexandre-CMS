import {documentEventHandler} from '@sanity/functions'

import {explainSkip, shouldTriggerDeploy, triggerDeploy} from '../../src/deploy/trigger.mjs'
import {safeLogger} from '../../src/ingestion/redact.mjs'

/**
 * Publish -> the site rebuilds.
 *
 * The blueprint's filter already narrows this to published articles; the check
 * is repeated here because the two are maintained separately and a filter is
 * easy to widen by accident. A deploy costs a build minute and, more to the
 * point, a stream of unexplained deploys makes the deployment list useless as
 * a record of what actually changed.
 *
 * A failed hook is logged and swallowed. The article is published either way,
 * and a function that goes red because a rebuild could not be started would
 * suggest a problem with the publish that does not exist. Re-running a build
 * by hand is one command — see the README.
 */
export const handler = documentEventHandler<{_id: string; _type: string}>(async ({event}) => {
  const logger = safeLogger(console)
  const document = event.data

  if (!shouldTriggerDeploy(document)) {
    logger.info(`no rebuild: ${explainSkip(document)}`)
    return
  }

  try {
    await triggerDeploy({
      hookUrl: process.env.VERCEL_DEPLOY_HOOK,
      reason: `article ${document._id}`,
      logger,
    })
  } catch (error) {
    // The hook URL is a secret and never appears in this line; the error type
    // carries a status code and nothing else.
    logger.error('the site rebuild could not be started', error)
  }
})
