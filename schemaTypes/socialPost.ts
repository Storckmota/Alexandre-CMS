import {defineField, defineType} from 'sanity'
import {EDITORIAL_DEFAULTS} from '../src/social/field-ownership.mjs'

/**
 * SocialPost — one post mirrored from a social platform.
 *
 * Two kinds of field live in this document and the split is enforced in code,
 * not by convention (see src/social/field-ownership.mjs):
 *
 *   MACHINE   platform, externalId, mediaType, caption, permalink,
 *             publishedAt, cover
 *             Written by the sync. Shown read-only in the Studio so that an
 *             editor never spends effort on a value the next sync overwrites.
 *
 *   EDITORIAL title, subtitle, featured, archived
 *             Written by a human. The sync is structurally incapable of
 *             touching these.
 *
 * Curation follows the normal edit -> draft -> Publish flow, like an article.
 * That leaves the stale-draft problem — a draft holds a copy of the machine
 * fields as they were when it was created, and publishing it later would roll
 * back whatever the sync wrote in the meantime — and that problem is solved in
 * the sync instead: when a draft exists, the machine-field patch is applied to
 * the draft as well as to the published document. See src/social/sync-plan.mjs.
 *
 * Documents are created by the sync (or by the one-off seed script), never by
 * hand: the "create" template and the "duplicate" action are removed in
 * sanity.config.ts, because a hand-made document would have no externalId and
 * a duplicate would break the one-document-per-externalId invariant.
 *
 * Videos are never copied. Only the cover image is stored here; the post
 * itself stays on the platform and is reached through `permalink`.
 */

const MEDIA_TYPES = [
  {title: 'Image', value: 'IMAGE'},
  {title: 'Video', value: 'VIDEO'},
  {title: 'Carousel', value: 'CAROUSEL_ALBUM'},
]

const PLATFORMS = [{title: 'Instagram', value: 'instagram'}]

export const socialPost = defineType({
  name: 'socialPost',
  title: 'Social post',
  type: 'document',
  groups: [
    {name: 'editorial', title: 'Editorial', default: true},
    {name: 'machine', title: 'From the platform'},
  ],
  fields: [
    // ---------------------------------------------------------------- editorial
    defineField({
      name: 'title',
      title: 'Title',
      type: 'string',
      group: 'editorial',
      description: 'Shown on the card. Yours to write — the platform does not provide one.',
      validation: (rule) => rule.max(80),
    }),
    defineField({
      name: 'subtitle',
      title: 'Subtitle',
      type: 'string',
      group: 'editorial',
      description: 'One supporting line under the title on the card.',
      validation: (rule) => rule.max(120),
    }),
    defineField({
      name: 'featured',
      title: 'Featured',
      type: 'boolean',
      group: 'editorial',
      description: 'Show this post first on the site.',
      initialValue: EDITORIAL_DEFAULTS.featured,
    }),
    defineField({
      name: 'archived',
      title: 'Archived',
      type: 'boolean',
      group: 'editorial',
      description: 'Hide this post from the site. Only you set this — the sync never does.',
      initialValue: EDITORIAL_DEFAULTS.archived,
    }),

    // ------------------------------------------------------------------ machine
    defineField({
      name: 'platform',
      title: 'Platform',
      type: 'string',
      group: 'machine',
      readOnly: true,
      options: {list: PLATFORMS},
      initialValue: 'instagram',
      description: 'Set by the sync.',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'externalId',
      title: 'External ID',
      type: 'string',
      group: 'machine',
      readOnly: true,
      description: 'This post’s id on the platform.',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'mediaType',
      title: 'Media type',
      type: 'string',
      group: 'machine',
      readOnly: true,
      options: {list: MEDIA_TYPES},
      description: 'Set by the sync.',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'cover',
      title: 'Cover image',
      type: 'image',
      group: 'machine',
      readOnly: true,
      description: 'Copied in at the first sync, because platform image links expire.',
      fields: [
        defineField({
          name: 'alt',
          title: 'Alternative text',
          type: 'string',
          description:
            'Optional: the site renders these covers as decorative, with the title and subtitle carrying the meaning.',
          validation: (rule) => rule.max(160),
        }),
      ],
    }),
    defineField({
      name: 'caption',
      title: 'Caption',
      type: 'text',
      rows: 4,
      group: 'machine',
      readOnly: true,
      description: 'The original caption. To change what the card says, edit Title and Subtitle.',
    }),
    defineField({
      name: 'permalink',
      title: 'Permalink',
      type: 'url',
      group: 'machine',
      readOnly: true,
      description: 'Where the card links to.',
      validation: (rule) => rule.required().uri({scheme: ['http', 'https']}),
    }),
    defineField({
      name: 'publishedAt',
      title: 'Published at',
      type: 'datetime',
      group: 'machine',
      readOnly: true,
      description: 'When the post went live on the platform.',
      validation: (rule) => rule.required(),
    }),
  ],
  orderings: [
    {
      title: 'Newest first',
      name: 'publishedAtDesc',
      by: [{field: 'publishedAt', direction: 'desc'}],
    },
    {
      title: 'Featured first',
      name: 'featuredFirst',
      by: [
        {field: 'featured', direction: 'desc'},
        {field: 'publishedAt', direction: 'desc'},
      ],
    },
  ],
  preview: {
    select: {
      title: 'title',
      caption: 'caption',
      media: 'cover',
      publishedAt: 'publishedAt',
      featured: 'featured',
      archived: 'archived',
    },
    prepare({title, caption, media, publishedAt, featured, archived}) {
      const date = publishedAt ? String(publishedAt).slice(0, 10) : 'no date'
      const flags = [featured ? 'Featured' : null, archived ? 'Archived' : null].filter(Boolean)
      // Before anyone writes a title, the caption stands in — clipped, because
      // an uncurated post otherwise sets a whole paragraph as the document
      // heading, in the list and above the form.
      const firstLine = String(caption || '').split('\n')[0].trim()
      const standIn = firstLine.length > 60 ? `${firstLine.slice(0, 57).trimEnd()}…` : firstLine
      return {
        title: title || standIn || 'Untitled post',
        subtitle: [date, ...flags].join(' · '),
        media,
      }
    },
  },
})
