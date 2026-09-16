#!/usr/bin/env node
/**
 * Run ingestion jobs from a terminal.
 *
 *   npm run ingest              drain the queue (up to five jobs)
 *   npm run ingest -- <jobId>   run one job
 *   npm run ingest -- --status  what is configured, without printing a secret
 *   npm run ingest -- --stale   jobs whose run never finished
 *   npm run ingest -- --requeue <jobId>
 *   npm run ingest -- --regenerate <jobId>
 *
 * The Sanity Function is the intended trigger in production. This is the same
 * core with the same effects, for the cases the Function does not cover: it is
 * not deployed, the feature is unavailable on the plan, or someone needs to
 * watch a job run.
 *
 * `--regenerate` rewrites the draft a job already produced. It refuses when a
 * human has edited it, and refuses outright when the article is published.
 */

import {
  buildWorkerContext,
  describeEnvironment,
  findStaleJobs,
  processJobById,
  processQueue,
  requeueJob,
} from '../src/ingestion/worker.mjs'
import {safeLogger} from '../src/ingestion/redact.mjs'

try {
  process.loadEnvFile()
} catch {
  // No .env on disk; the variables may still come from the environment.
}

const logger = safeLogger(console)
const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const valueAfter = (name) => args[args.indexOf(`--${name}`) + 1]

function printStatus() {
  const status = describeEnvironment()
  console.log('Aringleb — ingestion worker')
  console.log('---------------------------')
  for (const [key, value] of Object.entries(status)) {
    console.log(`  ${key.padEnd(20)} ${value}`)
  }
}

async function main() {
  if (flag('status')) {
    printStatus()
    return 0
  }

  const context = buildWorkerContext({logger})

  if (!context.ready) {
    printStatus()
    console.log('')
    console.log(`Not ready: ${context.missing.join(', ')} must be set.`)
    console.log('Nothing was read and nothing was written.')
    // Exit 0: this is a documented, expected state while the project is being
    // set up, and a red run teaches people to ignore red runs.
    return 0
  }

  if (flag('stale')) {
    const stale = await findStaleJobs({context})
    if (stale.length === 0) {
      console.log('No job is stuck.')
      return 0
    }
    console.log(`${stale.length} job(s) whose run never finished:`)
    for (const job of stale) {
      console.log(`  ${job._id}  ${job.status}  locked ${job.lockedAt}  attempt ${job.attempts}`)
    }
    console.log('')
    console.log('To run one again:  npm run ingest -- --requeue <jobId>')
    return 0
  }

  if (flag('requeue')) {
    const id = valueAfter('requeue')
    if (!id) {
      console.error('--requeue needs a job id')
      return 1
    }
    const {requeued, reason} = await requeueJob({
      context,
      id,
    })
    if (requeued) {
      console.log('Back in the queue.')
      return 0
    }
    console.log(`Not requeued: ${reason}.`)
    if (reason === 'lock-too-fresh' || reason === 'still-running') {
      console.log('')
      console.log('Something may still be running it. Wait, look again with --stale,')
      console.log('Stop any local worker and wait at least 30 minutes before recovery.')
    }
    return 1
  }

  if (flag('regenerate')) {
    const id = valueAfter('regenerate')
    if (!id) {
      console.error('--regenerate needs a job id')
      return 1
    }
    const result = await processJobById({context, id, options: {regenerate: true}})
    console.log(JSON.stringify({outcome:result.outcome,status:result.status,articleId:result.articleId,error:result.error}, null, 2))
    return result.outcome === 'stopped' ? 1 : 0
  }

  const positional = args.find((arg) => !arg.startsWith('--'))
  if (positional) {
    const result = await processJobById({context, id: positional})
    console.log(JSON.stringify({outcome:result.outcome,status:result.status,articleId:result.articleId,error:result.error}, null, 2))
    return result.outcome === 'stopped' ? 1 : 0
  }

  const results = await processQueue({context})
  if (results.length === 0) {
    console.log('The queue is empty.')
    return 0
  }

  for (const result of results) {
    console.log(`${result.id}  ${result.outcome}  ${result.status ?? ''}`)
  }
  return results.some((result) => result.outcome === 'stopped') ? 1 : 0
}

try { process.exit(await main()) }
catch { logger.error("Worker failed. Check configuration and the job status; details withheld."); process.exit(1) }
