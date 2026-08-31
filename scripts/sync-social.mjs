#!/usr/bin/env node
/**
 * Entry point for the social sync.
 *
 * NOT WIRED TO INSTAGRAM YET, on purpose.
 *
 * The decision logic is finished and tested (src/social/), but the part that
 * talks to Meta is deliberately unwritten: how we authenticate depends on
 * facts nobody has checked yet — whether the account has a linked Facebook
 * Page and a Business portfolio, and therefore whether we use Instagram Login
 * (a 60-day token that has to be renewed) or Facebook Login with a System User
 * token (longer-lived, but revocable). Guessing that would mean writing an
 * OAuth flow twice.
 *
 * Until then this script reports what is missing and exits cleanly. It is
 * wired to a manual-only workflow, so nothing runs on a schedule and nothing
 * fails on a timer.
 *
 * When the discovery phase is done, the remaining work is:
 *   1. src/social/instagram.mjs  — fetch the media edge, return raw objects
 *   2. src/social/sanity-writer.mjs — load stored posts, apply a plan
 *   3. here — inject both into runInstagramSync() and trigger the deploy hook
 *      only when result.deployRequired is true
 */

const REQUIRED = [
  {name: 'IG_ACCESS_TOKEN', why: 'read the Instagram media edge'},
  {name: 'IG_USER_ID', why: 'know whose media to read'},
  {name: 'SANITY_PROJECT_ID', why: 'know which Sanity project to write to'},
  {name: 'SANITY_DATASET', why: 'know which dataset to write to'},
  {name: 'SANITY_WRITE_TOKEN', why: 'write social posts into Sanity'},
]

function main() {
  const missing = REQUIRED.filter(({name}) => !process.env[name])

  console.log('Aringleb — social sync')
  console.log('----------------------')
  console.log('Status: NOT IMPLEMENTED — the Meta integration is still blocked.')
  console.log('')
  console.log('Blocked on a human decision, not on code:')
  console.log('  - is the account a professional (Business or Creator) account?')
  console.log('  - is a Facebook Page linked to it?')
  console.log('  - does a Meta Business portfolio exist?')
  console.log('  - therefore: Instagram Login or Facebook Login, and which token lifetime?')
  console.log('')

  if (missing.length > 0) {
    console.log('Environment not configured yet. Missing:')
    for (const {name, why} of missing) console.log(`  - ${name}  (to ${why})`)
  } else {
    console.log('Environment looks complete, but no platform client exists yet.')
  }

  console.log('')
  console.log('No request was made and nothing was written. Exiting successfully.')

  // Exit 0 on purpose: this is a documented, expected state, not a failure.
  // A red run every time someone opens the Actions tab would train everyone to
  // ignore red runs by the time the real sync can fail for a real reason.
  return 0
}

process.exit(main())
