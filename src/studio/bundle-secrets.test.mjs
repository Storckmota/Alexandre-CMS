import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

/**
 * Nothing the Studio bundles may be a credential.
 *
 * The Studio is a browser application. Anything reachable from
 * sanity.config.ts is compiled into a bundle that anyone who opens the Studio
 * can read, and Vite inlines `process.env.X` at build time for exactly the
 * variables the config names. So the rule is simple and the check is blunt:
 * the Studio's own source may read `SANITY_STUDIO_*` and nothing else.
 *
 * This runs against the source rather than the built bundle so that it fails
 * in `npm test`, before a build exists. `npm run build:check` runs the same
 * idea against the real output.
 */

const STUDIO_ENTRY_POINTS = [
  '../../sanity.config.ts',
  '../studio/ClientNavbar.tsx',
  '../studio/mode.mjs',
  '../studio/theme.ts',
  '../../schemaTypes/index.ts',
  '../../schemaTypes/article.ts',
  '../../schemaTypes/articleIngestion.ts',
  '../../schemaTypes/socialPost.ts',
  '../studio/structure.ts',
  '../studio/ingestion/tool.ts',
  '../studio/ingestion/IngestionTool.tsx',
  '../studio/ingestion/submit.ts',
  '../studio/ingestion/useIngestions.ts',
]

/** Names that must never be readable from browser code. */
const SERVER_ONLY = [
  'OPENAI_API_KEY',
  'OPENAI_ARTICLE_MODEL',
  'OPENAI_TRANSCRIBE_MODEL',
  'IG_ACCESS_TOKEN',
  'IG_USER_ID',
  'IG_APP_SECRET',
  'SANITY_WRITE_TOKEN',
  'VERCEL_DEPLOY_HOOK',
]

const sources = await Promise.all(
  STUDIO_ENTRY_POINTS.map(async (path) => ({
    path,
    text: await readFile(new URL(path, import.meta.url), 'utf8'),
  })),
)

test('no server-only variable is named anywhere the Studio can reach', () => {
  for (const {path, text} of sources) {
    for (const name of SERVER_ONLY) {
      assert.doesNotMatch(text, new RegExp(name), `${path} names ${name}, which is server-only`)
    }
  }
})

test('the Studio reads only SANITY_STUDIO_* from the environment', () => {
  for (const {path, text} of sources) {
    for (const match of text.matchAll(/process\.env\.([A-Z0-9_]+)/g)) {
      assert.match(
        match[1],
        /^SANITY_STUDIO_/,
        `${path} reads ${match[1]}; only SANITY_STUDIO_* may be inlined into a public bundle`,
      )
    }
  }
})

test('the Studio imports nothing that talks to Meta or OpenAI', async () => {
  // The tool writes a job document with the signed-in user's credentials and
  // stops. If it ever imported an integration, the integration's constants —
  // and eventually its key handling — would be in the browser bundle.
  const forbidden = /from ['"].*integrations\/(instagram|openai|media-fetch|sanity-writer)/
  for (const {path, text} of sources) {
    assert.doesNotMatch(text, forbidden, `${path} imports a server-side integration`)
  }
})

test('the Studio imports no worker or deploy code', async () => {
  for (const {path, text} of sources) {
    assert.doesNotMatch(text, /from ['"].*(worker\.mjs|deploy\/trigger)/, `${path}`)
  }
})

test('the ingestion tool reaches the pure core, and only the pure core', async () => {
  const tool = sources.find((source) => source.path.endsWith('submit.ts')).text
  const imports = [...tool.matchAll(/from '([^']+)'/g)].map((match) => match[1])

  for (const specifier of imports) {
    assert.ok(
      specifier.startsWith('@sanity/') ||
        specifier.startsWith('../../ingestion/') ||
        specifier.startsWith('../../content/'),
      `submit.ts imports ${specifier}, which is outside the pure core`,
    )
  }
})
