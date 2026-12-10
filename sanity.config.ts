import {visionTool} from '@sanity/vision'
import {defineConfig} from 'sanity'
import {structureTool} from 'sanity/structure'

import {schemaTypes} from './schemaTypes'
import {ClientNavbar} from './src/studio/ClientNavbar'
import {ClientLayout} from './src/studio/ClientLayout'
import {articleIngestionTool} from './src/studio/ingestion/tool'
import {resolveStudioMode, STUDIO_MODES, toolsForMode} from './src/studio/mode.mjs'
import {structure} from './src/studio/structure'
import {aringlebTheme} from './src/studio/theme'

/**
 * Studio configuration.
 *
 * Nothing here is hardcoded to a Sanity project: the project id and dataset
 * arrive from the environment, so this repository can be read, built and
 * reviewed before a Sanity project exists. See .env.example and the README.
 *
 * SANITY_STUDIO_* variables are compiled into the Studio bundle and are
 * therefore PUBLIC. A project id and a dataset name are meant to be public.
 * An API token is not, and must never be given this prefix.
 */

const projectId = process.env.SANITY_STUDIO_PROJECT_ID
const dataset = process.env.SANITY_STUDIO_DATASET || 'production'

if (!projectId) {
  throw new Error(
    [
      'SANITY_STUDIO_PROJECT_ID is not set, so the Studio cannot be started or built.',
      '',
      'This is expected until a Sanity project exists. To create one:',
      '  1. npx sanity login',
      '  2. npx sanity init --create-project "Alexander Ringleb" --dataset production',
      '  3. copy .env.example to .env and fill in SANITY_STUDIO_PROJECT_ID',
      '',
      'Both values are public identifiers, not secrets.',
    ].join('\n'),
  )
}

/**
 * The GROQ playground is genuinely useful while wiring the site's read layer,
 * and pure noise for the person writing articles. It is therefore opt-in:
 * SANITY_STUDIO_ENABLE_VISION=true while developing, absent for Alexander.
 */
const enableVision = process.env.SANITY_STUDIO_ENABLE_VISION === 'true'
const studioMode = resolveStudioMode(process.env.SANITY_STUDIO_MODE)

/**
 * Types whose documents are created by code, never by a person. Each one
 * derives its document id from something a hand-made document would not have
 * — see the schema block below.
 */
const MACHINE_CREATED_TYPES = ['socialPost', 'articleIngestion', 'integrationStatus', 'siteDeployReceipt']

export default defineConfig({
  name: 'default',
  title: 'Alexander Ringleb',

  projectId,
  dataset,
  theme: aringlebTheme,

  plugins: [
    // "Create article" is the one client screen. It uploads the supplied
    // assets and writes a job with the signed-in user's credentials, then the
    // server-side Function decides between draft and gated publication. No
    // Meta or OpenAI key ever reaches this bundle.
    articleIngestionTool({mode: studioMode}),
    ...(studioMode === STUDIO_MODES.ADMIN
      ? [structureTool({structure}), ...(enableVision ? [visionTool()] : [])]
      : []),
  ],

  // The first resolved tool owns `/`. Filtering here also prevents optional
  // tools from quietly widening the client surface.
  tools: (previous) => toolsForMode(previous, studioMode, enableVision),

  studio:
    studioMode === STUDIO_MODES.CLIENT
      ? {
          components: {
            layout: ClientLayout,
            navbar: ClientNavbar,
          },
        }
      : undefined,

  /**
   * Studio features this site does not use, switched off.
   *
   * Seeing the real Studio made the case: the top bar carried Releases and
   * Scheduled Drafts, and the Content pane carried "View Scheduled Drafts" and
   * "View Content Releases" — four entries into workflows nobody here will run,
   * competing with the two that matter.
   *
   * There is a second reason. A new Sanity project starts with a temporary
   * trial of paid features, so leaving these on would mean the Studio quietly
   * changes shape for Alexander the day the trial ends. Off is off, either way.
   */
  tasks: {enabled: false},
  releases: {enabled: false},
  scheduledDrafts: {enabled: false},
  scheduledPublishing: {enabled: false},
  variants: {enabled: false},
  // Studio 6.11 resolves the quoted promotional card through the remote
  // Studio Announcements subsystem. Client mode disables that supported
  // subsystem; admin mode retains release notes for developers.
  announcements: {enabled: studioMode !== STUDIO_MODES.CLIENT},

  schema: {
    types: schemaTypes,

    /**
     * Operational types are never created by hand, for the same structural reason:
     * the document id is derived from something a hand-made document would
     * not have.
     *
     *   socialPost        the platform's externalId, which is what makes
     *                     deduplication a property of the data
     *   articleIngestion  an idempotency key, which is what makes running the
     *                     same job twice safe
     *
     * Removing the template removes the "create" affordance. Social posts are
     * created by the sync, jobs by the Create article tool.
     */
    templates: (prev) =>
      studioMode === STUDIO_MODES.CLIENT
        ? []
        : prev.filter((template) => !MACHINE_CREATED_TYPES.includes(template.schemaType)),
  },

  document: {
    actions: (prev, context) => {
      if (!MACHINE_CREATED_TYPES.includes(context.schemaType)) return prev
      // Duplicating would produce a second document for one post, or a second
      // job pointing at the one article it already made.
      return prev.filter((action) => action.action !== 'duplicate')
    },
  },
})
