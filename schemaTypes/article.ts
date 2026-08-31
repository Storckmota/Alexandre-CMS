import {defineArrayMember, defineField, defineType} from 'sanity'

/**
 * Article — the editorial document.
 *
 * Deliberately NOT modelled here:
 *   - `id`     -> Sanity already provides `_id`
 *   - `status` -> Sanity already has draft/published; a parallel field would
 *                 create two sources of truth for the same fact.
 *
 * Publishing model: normal draft -> Publish. The site build reads published
 * documents only; drafts are never fetched.
 */

/**
 * Provisional taxonomy. The public naming of the editorial area (Insights /
 * Journal / Perspective / ...) is NOT decided yet and is not encoded here.
 * Values are stable slugs, so renaming a label never rewrites stored data.
 * To change the list, edit CATEGORIES only. To remove a value already in use,
 * migrate the affected documents first.
 */
const CATEGORIES = [
  {title: 'Miami Market', value: 'market'},
  {title: 'Hospitality & Operations', value: 'hospitality'},
  {title: 'Investment & Visas', value: 'investment'},
  {title: 'Notes', value: 'notes'},
]

export const article = defineType({
  name: 'article',
  title: 'Article',
  type: 'document',
  groups: [
    {name: 'content', title: 'Content', default: true},
    {name: 'meta', title: 'Publishing'},
    {name: 'seo', title: 'SEO'},
  ],
  fields: [
    defineField({
      name: 'title',
      title: 'Title',
      type: 'string',
      group: 'content',
      description: 'The headline of the piece, as it appears on the page.',
      validation: (rule) => rule.required().max(120),
    }),
    defineField({
      name: 'slug',
      title: 'Slug',
      type: 'slug',
      group: 'content',
      description:
        'The URL segment for this article. Generated from the title. Change it before the first publish, not after: changing a published slug breaks existing links.',
      options: {source: 'title', maxLength: 96},
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'kicker',
      title: 'Kicker',
      type: 'string',
      group: 'content',
      description:
        'Short label above the headline, set in small caps by the site. Optional. Example: "Market note".',
      validation: (rule) => rule.max(48),
    }),
    defineField({
      name: 'excerpt',
      title: 'Excerpt',
      type: 'text',
      rows: 3,
      group: 'content',
      description:
        'One or two sentences. Used on the article index, on the home teaser, and as the fallback meta description.',
      validation: (rule) => rule.required().max(240),
    }),
    defineField({
      name: 'coverImage',
      title: 'Cover image',
      type: 'image',
      group: 'content',
      options: {hotspot: true},
      description: 'Used on the article page, on listings, and as the social sharing image.',
      fields: [
        defineField({
          name: 'alt',
          title: 'Alternative text',
          type: 'string',
          description:
            'Describe the image for screen readers and for when the image fails to load.',
          validation: (rule) => rule.required().max(160),
        }),
      ],
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'body',
      title: 'Body',
      type: 'array',
      group: 'content',
      description:
        'Only the blocks the site can actually render are offered. Anything beyond this list needs a design decision first.',
      of: [
        defineArrayMember({
          type: 'block',
          styles: [
            {title: 'Paragraph', value: 'normal'},
            {title: 'Heading', value: 'h2'},
            {title: 'Subheading', value: 'h3'},
            {title: 'Quote', value: 'blockquote'},
          ],
          lists: [
            {title: 'Bulleted', value: 'bullet'},
            {title: 'Numbered', value: 'number'},
          ],
          marks: {
            decorators: [
              {title: 'Bold', value: 'strong'},
              {title: 'Italic', value: 'em'},
            ],
            annotations: [
              defineArrayMember({
                name: 'link',
                title: 'Link',
                type: 'object',
                fields: [
                  defineField({
                    name: 'href',
                    title: 'URL',
                    type: 'url',
                    validation: (rule) =>
                      rule.required().uri({scheme: ['http', 'https', 'mailto', 'tel']}),
                  }),
                ],
              }),
            ],
          },
        }),
        defineArrayMember({
          type: 'image',
          title: 'Image',
          options: {hotspot: true},
          fields: [
            defineField({
              name: 'alt',
              title: 'Alternative text',
              type: 'string',
              validation: (rule) => rule.required().max(160),
            }),
            defineField({
              name: 'caption',
              title: 'Caption',
              type: 'string',
              description: 'Optional. Shown below the image.',
              validation: (rule) => rule.max(200),
            }),
          ],
        }),
      ],
      validation: (rule) => rule.required().min(1),
    }),
    defineField({
      name: 'category',
      title: 'Category',
      type: 'string',
      group: 'meta',
      description: 'Provisional list, easy to change while the editorial line settles.',
      options: {list: CATEGORIES, layout: 'radio'},
      initialValue: 'market',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'publishedAt',
      title: 'Publication date',
      type: 'datetime',
      group: 'meta',
      description: 'The date shown on the article and used for ordering. Defaults to now.',
      initialValue: () => new Date().toISOString(),
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'featured',
      title: 'Featured',
      type: 'boolean',
      group: 'meta',
      description: 'Give this article priority placement on the site.',
      initialValue: false,
    }),
    defineField({
      name: 'seoTitle',
      title: 'SEO title',
      type: 'string',
      group: 'seo',
      description:
        'Overrides the title in search results and link previews. Leave empty to use the title.',
      validation: (rule) =>
        rule.max(60).warning('Titles over 60 characters get truncated in search results.'),
    }),
    defineField({
      name: 'seoDescription',
      title: 'SEO description',
      type: 'text',
      rows: 2,
      group: 'seo',
      description:
        'Overrides the description in search results and link previews. Leave empty to use the excerpt.',
      validation: (rule) =>
        rule
          .max(160)
          .warning('Descriptions over 160 characters get truncated in search results.'),
    }),
  ],
  orderings: [
    {
      title: 'Newest first',
      name: 'publishedAtDesc',
      by: [{field: 'publishedAt', direction: 'desc'}],
    },
    {
      title: 'Oldest first',
      name: 'publishedAtAsc',
      by: [{field: 'publishedAt', direction: 'asc'}],
    },
  ],
  preview: {
    select: {
      title: 'title',
      publishedAt: 'publishedAt',
      media: 'coverImage',
      featured: 'featured',
    },
    prepare({title, publishedAt, media, featured}) {
      const date = publishedAt ? String(publishedAt).slice(0, 10) : 'no date'
      return {
        title: title || 'Untitled',
        subtitle: featured ? date + ' · Featured' : date,
        media,
      }
    },
  },
})
