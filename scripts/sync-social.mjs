#!/usr/bin/env node
/**
 * Mirror the Instagram feed into socialPost documents.
 *
 *   npm run sync:social
 *   npm run sync:social -- --dry-run    decide, print, write nothing
 *
 * The decision logic has been finished and tested since the first pass
 * (src/social/), and takes every side effect as an injected function. This
 * supplies the real ones — and supplies the same Instagram client the article
 * ingestion uses, so the two flows share one set of guards, one normaliser and
 * one host allow-list rather than growing two.
 *
 * Nothing runs on a schedule. The workflow is manual-only until a real token
 * exists and a real run has been watched; see .github/workflows/social-sync.yml.
 */

import {createClient} from '@sanity/client'

import {createInstagramClient} from '../src/integrations/instagram-client.mjs'
import {createSocialSyncEffects} from '../src/integrations/social-sync-effects.mjs'
import {readSanityConfig} from '../src/integrations/sanity-writer.mjs'
import {describeToken} from '../src/integrations/instagram-auth.mjs'
import {safeLogger} from '../src/ingestion/redact.mjs'
import {EXISTING_POSTS_CLIENT_OPTIONS, EXISTING_POSTS_QUERY} from '../src/social/queries.mjs'
import {normalizeInstagramMediaList} from '../src/social/normalize.mjs'
import {buildSyncPlan, summarizePlan} from '../src/social/sync-plan.mjs'
import {runInstagramSync, SYNC_STATUS} from '../src/social/run.mjs'
import {triggerDeploy} from '../src/deploy/trigger.mjs'

try {
  process.loadEnvFile()
} catch {
  // No .env on disk; the variables may still come from the environment.
}

const logger = safeLogger(console)
const dryRun = process.argv.includes('--dry-run')

function reportNotConfigured(missing) {
  console.log('Aringleb — social sync')
  console.log('----------------------')
  console.log('Not configured yet. Missing:')
  for (const name of missing) console.log(`  - ${name}`)
  console.log('')
  console.log(`IG_ACCESS_TOKEN: ${describeToken(process.env.IG_ACCESS_TOKEN)}`)
  console.log('')
  console.log('No request was made and nothing was written.')
  // Exit 0 on purpose: this is a documented, expected state, not a failure. A
  // red run every time someone opens the Actions tab trains everyone to ignore
  // red runs by the time the sync can fail for a real reason.
  return 0
}

async function main() {
  const sanity = readSanityConfig()
  const instagram = createInstagramClient({logger})

  const missing = [...(sanity.missing ?? []), ...(instagram.missing ?? [])]
  if (missing.length > 0) return reportNotConfigured(missing)

  const client = createClient({
    projectId: sanity.projectId,
    dataset: sanity.dataset,
    apiVersion: sanity.apiVersion,
    token: sanity.token,
    // The perspective and CDN settings that actually return drafts. Measured
    // against the live API; see src/social/queries.mjs before changing either.
    ...EXISTING_POSTS_CLIENT_OPTIONS,
  })

  if (dryRun) {
    // The same three reads, none of the writes. Useful the first time a real
    // token exists and nobody wants to find out what it does by watching it.
    const raw = await instagram.fetchRecentMedia()
    const {items, errors} = normalizeInstagramMediaList(raw)
    const existing = await client.fetch(EXISTING_POSTS_QUERY)
    const plan = buildSyncPlan({incoming: items, existing})

    console.log(JSON.stringify({summary: summarizePlan(plan), normalizationErrors: errors}, null, 2))
    console.log('')
    console.log('Dry run: nothing was written.')
    return 0
  }

  const result = await runInstagramSync({
    ...createSocialSyncEffects({client, instagram, logger}),
    logger,
  })

  console.log(JSON.stringify({status: result.status, summary: result.summary}, null, 2))

  if (result.status === SYNC_STATUS.ABORTED) {
    console.error(`Aborted: ${result.reason}`)
    return 1
  }

  // Only when something actually changed. An unchanged feed must never spend a
  // build, or the deployment list stops meaning anything.
  if (result.deployRequired) {
    await triggerDeploy({
      hookUrl: process.env.VERCEL_DEPLOY_HOOK,
      reason: 'social posts synced',
      logger,
    })
  }

  return 0
}

process.exit(await main())
