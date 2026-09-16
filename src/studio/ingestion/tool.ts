import {ComposeIcon} from '@sanity/icons/Compose'
import {definePlugin, type Tool} from 'sanity'

import IngestionTool from './IngestionTool'

export interface IngestionToolOptions {
  mode: 'client' | 'admin'
}

/**
 * The tool registration.
 *
 * Kept apart from the component so that sanity.config.ts imports one small
 * module rather than pulling the whole screen into the config's own graph.
 */
export const articleIngestionTool = definePlugin<IngestionToolOptions>((options) => ({
  name: 'article-ingestion',
  tools: [
    {
      name: 'ingestion',
      title: 'Create article',
      icon: ComposeIcon,
      component: IngestionTool,
      options,
      canHandleIntent: () => false,
    } satisfies Tool<IngestionToolOptions>,
  ],
}))
