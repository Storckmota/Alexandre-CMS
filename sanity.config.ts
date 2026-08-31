import {visionTool} from '@sanity/vision'
import {defineConfig} from 'sanity'
import {structureTool} from 'sanity/structure'

import {schemaTypes} from './schemaTypes'
import {structure} from './src/studio/structure'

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

export default defineConfig({
  name: 'default',
  title: 'Alexander Ringleb',

  projectId,
  dataset,

  plugins: [structureTool({structure}), ...(enableVision ? [visionTool()] : [])],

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

  schema: {
    types: schemaTypes,

    // Social posts are created by the sync (or by the one-off seed), never by
    // hand: a hand-made document would have no externalId, which is the basis
    // of its document id and of deduplication. Removing the template removes
    // the "create" affordance for that type.
    templates: (prev) => prev.filter((template) => template.schemaType !== 'socialPost'),
  },

  document: {
    actions: (prev, context) => {
      if (context.schemaType !== 'socialPost') return prev
      // Duplicating would produce a second document for the same externalId
      // and quietly break the one-document-per-post invariant.
      return prev.filter((action) => action.action !== 'duplicate')
    },
  },
})
