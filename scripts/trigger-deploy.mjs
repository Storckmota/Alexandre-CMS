#!/usr/bin/env node
/**
 * Rebuild the site by hand.
 *
 *   npm run deploy:site
 *
 * The Sanity Function does this automatically when an article is published.
 * This exists for the times that did not happen: the function is not deployed,
 * a build failed and needs re-running, or something was changed outside the
 * Studio.
 *
 * It starts a real production build, so it asks for `--yes` rather than
 * running on a typo.
 */

import {triggerDeploy} from '../src/deploy/trigger.mjs'
import {safeLogger} from '../src/ingestion/redact.mjs'

try {
  process.loadEnvFile()
} catch {
  // No .env on disk; the variable may still come from the environment.
}

const logger = safeLogger(console)
const args = process.argv.slice(2)
const hookUrl = process.env.VERCEL_DEPLOY_HOOK

async function main() {
  if (!hookUrl) {
    console.log('VERCEL_DEPLOY_HOOK is not set, so no build can be started.')
    console.log('')
    console.log('Get the URL from the Vercel project (Settings > Git > Deploy Hooks)')
    console.log('and put it in .env. Treat it as a secret: anyone holding it can')
    console.log('start a production build.')
    return 0
  }

  if (!args.includes('--yes')) {
    console.log('This starts a real production build of aringleb.vercel.app.')
    console.log('')
    console.log('  npm run deploy:site -- --yes')
    return 0
  }

  const reason = args.find((arg) => !arg.startsWith('--')) ?? 'manual rebuild'

  try {
    const result = await triggerDeploy({hookUrl, reason, logger})
    console.log(result.triggered ? 'Build requested.' : `Not started: ${result.reason}`)
    return 0
  } catch (error) {
    // The hook URL is a secret and is never printed, here or in the error.
    console.error(`The deploy hook refused the request${error.status ? ` (${error.status})` : ''}.`)
    return 1
  }
}

process.exit(await main())
