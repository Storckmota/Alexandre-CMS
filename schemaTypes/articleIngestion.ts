import {defineArrayMember, defineField, defineType} from 'sanity'

import {ARTICLE_CATEGORIES, DEFAULT_ARTICLE_CATEGORY} from '../src/content/categories.mjs'
import {isValidInstagramUrl} from '../src/ingestion/instagram-url.mjs'
import {MEDIA_FILE_TYPE, MEDIA_IMAGE_TYPE, SOURCE_TYPE} from '../src/ingestion/submission.mjs'
import {STATUS, STATUSES} from '../src/ingestion/states.mjs'

/**
 * ArticleIngestion — one attempt to turn a source into an article.
 *
 * This is an operational document, not editorial content. It exists so that a
 * run can be started, watched while it happens, understood after it fails, and
 * retried — and so that two runs of the same job cannot both write an article.
 * Nothing here is ever published to the site; the site does not read this type.
 *
 * Three ownerships meet in it and the split is enforced in code
 * (src/ingestion/ownership.mjs), not by convention:
 *
 *   INPUT     what the editor asked for. Editable, because the most common
 *             repair after a failure is "paste the transcript and try again".
 *   IDENTITY  sourceType and idempotencyKey. Set once. Changing either would
 *             detach the job from the article it already produced.
 *   MACHINE   what the run recorded. Read-only in the Studio: a hand-typed
 *             `articleRef` would point the idempotency check at the wrong
 *             article, and a hand-set `status` would let a job be claimed twice.
 *
 * `liveEdit` is on, and it is the one place in this project where that is
 * right. A job has no editorial content to review, so a draft/publish cycle
 * would only mean the worker and the Studio looking at two different copies of
 * the same row — the worker writing progress to the published document while
 * the editor watches a stale draft.
 *
 * The article starts as a fenced draft. It is published only when the explicit
 * server-side auto-publish policy is enabled and every editorial gate passes;
 * otherwise the draft remains available for human review.
 */

const SOURCE_TYPES = [
  {title: 'Transcript or media', value: SOURCE_TYPE.TRANSCRIPT},
  {title: 'Instagram post or reel', value: SOURCE_TYPE.INSTAGRAM},
]

/**
 * How each status reads in the Studio.
 *
 * Written for the person watching, not for the log: "Fetching the post" says
 * what is happening, `fetching_source` says what the field contains.
 */
export const STATUS_LABELS: Record<string, string> = {
  [STATUS.LEGACY_INPUT_REQUIRED]: "Needs more material",
  [STATUS.INPUT_REQUIRED]: 'Needs something from you',
  [STATUS.QUEUED]: 'Waiting to start',
  [STATUS.FETCHING_SOURCE]: 'Reading the source',
  [STATUS.TRANSCRIBING]: 'Transcribing',
  [STATUS.ANALYZING_MEDIA]: 'Looking at the image',
  [STATUS.GENERATING]: 'Writing the draft',
  [STATUS.NEEDS_COVER]: 'Draft ready — needs a cover image',
  [STATUS.READY_FOR_REVIEW]: 'Draft ready for review',
  [STATUS.NEEDS_ATTENTION]: 'Needs your attention',
  [STATUS.PUBLISHED]: 'Published',
  [STATUS.FAILED]: 'Stopped',
}

export const articleIngestion = defineType({
  name: 'articleIngestion',
  title: 'Article ingestion',
  type: 'document',
  liveEdit: true,
  groups: [
    {name: 'input', title: 'Source', default: true},
    {name: 'run', title: 'Run'},
  ],
  fields: [
    // ------------------------------------------------------------- identity
    defineField({
      name: 'sourceType',
      title: 'Starting from',
      type: 'string',
      group: 'input',
      options: {list: SOURCE_TYPES, layout: 'radio'},
      description: 'How the next run should collect material for this Instagram source.',
      validation: (rule) => rule.required(),
    }),

    // ---------------------------------------------------------------- input
    defineField({
      name: 'instagramUrl',
      title: 'Instagram link',
      type: 'url',
      group: 'input',
      description: 'A post or reel belonging to the connected professional account.',
      validation: (rule) =>
        rule.custom((value) => {
          if (typeof value !== 'string' || value.trim() === '') {
            return 'Paste the link to the post or reel.'
          }
          // The same check the pipeline runs, so the Studio never accepts a
          // link the worker will refuse. See src/ingestion/instagram-url.mjs.
          return isValidInstagramUrl(value) || 'That is not a link to a single Instagram post.'
        }),
    }),
    defineField({
      name: 'suppliedCaption',
      title: 'Caption',
      type: 'text',
      rows: 6,
      group: 'input',
      description:
        'What he wrote under the post. When filled in, this takes precedence over the caption from Instagram.',
    }),
    defineField({
      name: 'suppliedTranscript',
      title: 'Transcript',
      type: 'text',
      rows: 12,
      group: 'input',
      description:
        'Alexander’s own words. When this is filled in it is used as-is — nothing is re-transcribed and nothing is invented from it.',
    }),
    defineField({
      name: 'sourceMedia',
      title: 'Attached media',
      type: 'array',
      group: 'input',
      description:
        'Audio or video to transcribe, and any stills. Optional — a transcript on its own is enough.',
      of: [
        defineArrayMember({
          name: MEDIA_FILE_TYPE,
          title: 'Audio or video',
          type: 'file',
          options: {accept: 'audio/*,video/*'},
        }),
        defineArrayMember({
          name: MEDIA_IMAGE_TYPE,
          title: 'Image',
          type: 'image',
          options: {hotspot: true},
        }),
      ],
    }),
    defineField({
      name: 'preferredCover',
      title: 'Cover image',
      type: 'image',
      group: 'input',
      options: {hotspot: true},
      description:
        'Optional. When empty, the reel’s own thumbnail is used; when neither exists the draft is written without one and the job says so.',
      fields: [
        defineField({
          name: 'alt',
          title: 'Alternative text',
          type: 'string',
          description: 'Describe the image. Copied to the article, where it is required.',
          validation: (rule) => rule.max(160),
        }),
      ],
    }),
    defineField({
      name: 'requestedCategory',
      title: 'Category',
      type: 'string',
      group: 'input',
      options: {list: ARTICLE_CATEGORIES.map((category) => ({...category})), layout: 'radio'},
      initialValue: DEFAULT_ARTICLE_CATEGORY,
      description: 'Where the article belongs. The draft can still be recategorised by hand.',
    }),
    defineField({
      name: 'outputLanguage',
      title: 'Language',
      type: 'string',
      group: 'input',
      initialValue: 'en',
      description: 'A language code, such as “en”. Articles are written in English by default.',
      validation: (rule) => rule.max(12),
    }),
    defineField({
      name: 'editorialNotes',
      title: 'Notes for this article',
      type: 'text',
      rows: 3,
      group: 'input',
      description:
        'Optional. What to emphasise, what to leave out. Guidance for the writing step — not facts to add.',
    }),
    defineField({
      name: 'analyzeMedia',
      title: 'Suggest a description for the image',
      type: 'boolean',
      group: 'input',
      initialValue: false,
      description:
        'Optional. Looks at the cover and suggests alternative text and a list of what is in frame. The suggestion is stored on this job for you to check — it is never added to the article and is never shown to the writing step.',
    }),
    defineField({
      name: 'submissionRevision',
      title: 'Submission revision',
      type: 'string',
      group: 'input',
      readOnly: true,
      hidden: true,
    }),

    // -------------------------------------------------------------- machine
    defineField({
      name: 'status',
      title: 'Status',
      type: 'string',
      group: 'run',
      readOnly: true,
      options: {list: STATUSES.map((value) => ({title: STATUS_LABELS[value] ?? value, value}))},
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'idempotencyKey',
      title: 'Job key',
      type: 'string',
      group: 'run',
      readOnly: true,
      description:
        'What makes running this twice safe: the job’s own id and the article’s id are both derived from it.',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'articleRef',
      title: 'Article',
      type: 'reference',
      group: 'run',
      readOnly: true,
      to: [{type: 'article'}],
      // Weak on purpose. The article this points at is a DRAFT until a human
      // publishes it, and a strong reference to a document that exists only as
      // a draft is a validation error — and would also refuse to let the
      // article be deleted, which is the editor's call, not the job's.
      weak: true,
      description: 'The draft this job produced. Written once, then never repointed.',
    }),
    defineField({
      name: 'coverAssetId',
      title: 'Copied cover asset',
      type: 'string',
      group: 'run',
      readOnly: true,
      description:
        'The image this job copied into Sanity, if any. Recorded so a retry never fetches and stores the same picture twice.',
    }),
    defineField({
      name: 'instagramExternalId',
      title: 'Instagram media id',
      type: 'string',
      group: 'run',
      readOnly: true,
    }),
    defineField({
      name: 'normalizedPermalink',
      title: 'Normalised link',
      type: 'url',
      group: 'run',
      readOnly: true,
      description: 'The link rebuilt into its canonical form, which is what is matched against.',
    }),
    defineField({
      name: 'sourceCaption',
      title: 'Original caption',
      type: 'text',
      rows: 4,
      group: 'run',
      readOnly: true,
    }),
    defineField({
      name: 'instagramLookup',
      title: 'The lookup',
      type: 'string',
      group: 'run',
      readOnly: true,
      options: {
        list: [
          {title: 'The post was found', value: 'found'},
          {title: 'Not found — written from what you supplied', value: 'not_found'},
        ],
      },
      description:
        'Whether the post was on the connected account. “Not found” is not a failure: the run carried on from the caption, transcript or media you attached.',
    }),
    defineField({
      name: 'transcriptionKey', title: 'Transcription source fingerprint', type: 'string', group: 'run', readOnly: true,
    }),
    defineField({
      name: 'sourcePublishedAt', title: 'Original post date', type: 'datetime', group: 'run', readOnly: true,
    }),
    defineField({
      name: 'sourceMediaType', title: 'Original media type', type: 'string', group: 'run', readOnly: true,
    }),
    defineField({
      name: 'normalizedTranscript',
      title: 'Transcript used',
      type: 'text',
      rows: 10,
      group: 'run',
      readOnly: true,
      description: 'Exactly what the writing step was given. Kept so a draft can be checked against it.',
    }),
    defineField({
      name: 'mediaAnalysis',
      title: 'What the image seems to show',
      type: 'object',
      group: 'run',
      readOnly: true,
      description:
        'A suggestion, not a finding. It was never shown to the writing step and nothing here is in the article — copy the description across yourself if it is right.',
      fields: [
        defineField({
          name: 'altSuggestion',
          title: 'Suggested alternative text',
          type: 'string',
          description: 'Check it against the image before using it. Empty means nothing safe could be said.',
        }),
        defineField({
          name: 'visualElements',
          title: 'In frame',
          type: 'array',
          of: [defineArrayMember({type: 'string'})],
        }),
        defineField({
          name: 'notes',
          title: 'Notes for the editor',
          type: 'array',
          of: [defineArrayMember({type: 'string'})],
        }),
        defineField({
          name: 'warnings',
          title: 'Warnings',
          type: 'array',
          description: 'What could not be described safely. Read these before trusting the suggestion.',
          of: [defineArrayMember({type: 'string'})],
        }),
        defineField({
          name: 'imageKey',
          title: 'Which image',
          type: 'string',
          description: 'What makes a retry recognise it has already looked at this picture.',
        }),
        defineField({name: 'model', title: 'Model', type: 'string'}),
        defineField({name: 'generatedAt', title: 'Looked at', type: 'datetime'}),
      ],
    }),
    defineField({
      name: 'generationCheckpoint',
      title: 'The article, as last generated',
      type: 'object',
      group: 'run',
      readOnly: true,
      description:
        'Kept so a retry after a failed save does not buy the same article twice. Reused only while the fingerprint still matches; a changed source or a changed prompt discards it.',
      fields: [
        defineField({
          name: 'inputHash',
          title: 'Input fingerprint',
          type: 'string',
          description: 'What this article was written from. It must still match, or the model is asked again.',
        }),
        defineField({name: 'promptVersion', title: 'Prompt version', type: 'string'}),
        defineField({name: 'model', title: 'Model', type: 'string'}),
        defineField({name: 'responseId', title: 'Response id', type: 'string'}),
        defineField({name: 'reusedGeneration', title: 'Reused generation checkpoint', type: 'boolean'}),
        defineField({
          name: 'article',
          title: 'The article',
          type: 'text',
          rows: 6,
          description: 'The validated structured output, as JSON. Read by a retry, never by a person.',
        }),
        defineField({name: 'generatedAt', title: 'Written at', type: 'datetime'}),
      ],
    }),
    defineField({
      name: 'attempts',
      title: 'Attempts',
      type: 'number',
      group: 'run',
      readOnly: true,
      initialValue: 0,
    }),
    defineField({
      name: 'lockedAt',
      title: 'Claimed at',
      type: 'datetime',
      group: 'run',
      readOnly: true,
      description: 'When the current run took the job. A second run seeing this stands down.',
    }),
    defineField({
      name: 'startedAt',
      title: 'First started',
      type: 'datetime',
      group: 'run',
      readOnly: true,
    }),
    defineField({
      name: 'completedAt',
      title: 'Finished',
      type: 'datetime',
      group: 'run',
      readOnly: true,
    }),
    defineField({
      name: 'publishedAt',
      title: 'Published',
      type: 'datetime',
      group: 'run',
      readOnly: true,
    }),
    defineField({
      name: 'attentionMessage',
      title: 'What is needed',
      type: 'string',
      group: 'run',
      readOnly: true,
      description: 'A safe, actionable request shown in the client history.',
    }),
    defineField({
      name: 'lastError',
      title: 'What stopped it',
      type: 'object',
      group: 'run',
      readOnly: true,
      fields: [
        defineField({name: 'stage', title: 'Stage', type: 'string'}),
        defineField({name: 'code', title: 'Code', type: 'string'}),
        defineField({
          name: 'message',
          title: 'Message',
          type: 'text',
          rows: 3,
          description:
            'Written for you, chosen from a fixed list. Upstream detail stays in the server log, which is where it belongs.',
        }),
        defineField({name: 'retryable', title: 'Worth retrying', type: 'boolean'}),
        defineField({name: 'occurredAt', title: 'When', type: 'datetime'}),
      ],
    }),
    defineField({
      name: 'generation',
      title: 'How the draft was written',
      type: 'object',
      group: 'run',
      readOnly: true,
      description: 'Kept so a published article can always be traced back to the run that drafted it.',
      fields: [
        defineField({name: 'provider', title: 'Provider', type: 'string'}),
        defineField({name: 'model', title: 'Model', type: 'string'}),
        defineField({
          name: 'promptVersion',
          title: 'Prompt version',
          type: 'string',
          description: 'Which version of the editorial instructions produced this.',
        }),
        defineField({
          name: 'inputHash',
          title: 'Input fingerprint',
          type: 'string',
          description: 'A hash of the source, so an unchanged source is recognisable as unchanged.',
        }),
        defineField({name: 'responseId', title: 'Response id', type: 'string'}),
        defineField({name: 'generatedAt', title: 'Written at', type: 'datetime'}),
        defineField({name: 'submissionRevision', title: 'Submission revision used', type: 'string'}),
        defineField({
          name: 'articleRev',
          title: 'Draft revision as written',
          type: 'string',
          description:
            'The article’s revision the moment this run wrote it. Any other value means a person has edited the draft since — which is what stops a regeneration from overwriting their work.',
        }),
        defineField({
          name: 'warnings',
          title: 'Warnings',
          type: 'array',
          description:
            'What the writing step was unsure about. Read these before publishing — they mark the places most worth checking.',
          of: [
            defineArrayMember({
              name: 'ingestionWarning',
              type: 'object',
              fields: [
                defineField({
                  name: 'kind',
                  title: 'Kind',
                  type: 'string',
                  options: {
                    list: [
                      {title: 'Factual', value: 'factual'},
                      {title: 'Editorial', value: 'editorial'},
                    ],
                  },
                }),
                defineField({name: 'message', title: 'Warning', type: 'text', rows: 2}),
              ],
              preview: {
                select: {kind: 'kind', message: 'message'},
                prepare({kind, message}) {
                  return {title: message || '(empty)', subtitle: kind || 'warning'}
                },
              },
            }),
          ],
        }),
        defineField({
          name: 'usage',
          title: 'Usage',
          type: 'object',
          description: 'Token counts only. No part of the source or the draft is stored here.',
          fields: [
            defineField({name: 'inputTokens', title: 'Input tokens', type: 'number'}),
            defineField({name: 'outputTokens', title: 'Output tokens', type: 'number'}),
            defineField({name: 'totalTokens', title: 'Total tokens', type: 'number'}),
          ],
        }),
      ],
    }),
  ],
  orderings: [
    {
      title: 'Newest first',
      name: 'createdAtDesc',
      by: [{field: '_createdAt', direction: 'desc'}],
    },
  ],
  preview: {
    select: {
      status: 'status',
      sourceType: 'sourceType',
      permalink: 'normalizedPermalink',
      caption: 'sourceCaption',
      transcript: 'suppliedTranscript',
      createdAt: '_createdAt',
      media: 'preferredCover',
    },
    prepare({status, sourceType, permalink, caption, transcript, createdAt, media}) {
      // A job has no title of its own, so the preview shows what it is working
      // from — clipped, because an untrimmed transcript would otherwise set a
      // whole paragraph as the document heading.
      const source =
        sourceType === SOURCE_TYPE.INSTAGRAM
          ? String(permalink || 'Instagram link')
          : String(caption || transcript || 'Transcript')
      const firstLine = source.split('\n')[0].trim()
      const clipped = firstLine.length > 64 ? `${firstLine.slice(0, 61).trimEnd()}…` : firstLine
      const date = createdAt ? String(createdAt).slice(0, 10) : ''
      return {
        title: clipped || 'Ingestion',
        subtitle: [STATUS_LABELS[status as string] ?? status ?? 'Unknown', date]
          .filter(Boolean)
          .join(' · '),
        media,
      }
    },
  },
})
