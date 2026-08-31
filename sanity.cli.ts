import {defineCliConfig} from 'sanity/cli'

/**
 * CLI configuration.
 *
 * The project id and dataset are read from the environment rather than written
 * here, so no identifier is invented before a real Sanity project exists.
 * `npx sanity init` will offer to write them into this file — decline, and put
 * them in .env instead, so that the two configs keep a single source.
 */
export default defineCliConfig({
  api: {
    projectId: process.env.SANITY_STUDIO_PROJECT_ID,
    dataset: process.env.SANITY_STUDIO_DATASET || 'production',
  },
})
