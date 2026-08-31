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

  deployment: {
    /**
     * The deployed Studio at https://aringleb-cms.sanity.studio
     *
     * Pinned rather than left to a prompt: without it, `sanity deploy` asks
     * which application to update, and accepting the wrong default would
     * publish a second Studio at a second address instead of updating this
     * one. It is a public identifier for that deployment, not a credential.
     */
    appId: 'yibiwiwcixbcb4d8bqq1pi6j',
  },
})
