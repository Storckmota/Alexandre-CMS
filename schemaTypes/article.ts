import {defineArrayMember, defineField, defineType} from 'sanity'

import {ARTICLE_CATEGORIES, DEFAULT_ARTICLE_CATEGORY} from '../src/content/categories.mjs'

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
 *
 * The list itself lives in src/content/categories.mjs: the ingestion schema
 * offers exactly these values, and the editorial prompt names them to the
 * model, and neither of those can import a .ts file. Edit it there. To remove
 * a value already in use, migrate the affected documents first.
 */
const CATEGORIES = ARTICLE_CATEGORIES.map((category) => ({...category}))

export const article = defineType({
  name: 'article',
  title: 'Article',
  type: 'document',
  groups: [
    {name: 'content', title: 'Content', default: true},
    {name: 'meta', title: 'Publishing'},
    {name: 'seo', title: 'Search & sharing'},
  ],
  fields: [
    defineField({name: "sourceUrl", title: "Original post", type: "url", group: "meta", validation: rule => rule.required().uri({scheme: ["https"]})}),
    defineField({name: "outputLanguage", title: "Language", type: "string", group: "meta", validation: rule => rule.required().regex(/^[a-z]{2}(-[A-Za-z]{2,8})?$/)}),
    defineField({name: "ingestionRef", title: "Source submission", type: "reference", to: [{type: "articleIngestion"}], weak: true, readOnly: true, group: "meta", validation: rule => rule.required()}),
    defineField({name: "generationProvenance", title: "Generation provenance", type: "object", readOnly: true, group: "meta", fields: [
      defineField({name: "provider", type: "string"}), defineField({name: "model", type: "string"}),
      defineField({name: "promptVersion", type: "string"}), defineField({name: "inputHash", type: "string"}),
      defineField({name: "generatedAt", type: "datetime"}),
    ]}),
    defineField({name: "editorialWarnings", title: "Review warnings", type: "array", of: [{name: "editorialWarning", type: "object", fields: [defineField({name: "kind", type: "string", options: {list: ["factual", "editorial"]}}), defineField({name: "message", type: "text"})]}], group: "meta"}),
    defineField({
      name: 'title',
      title: 'Title',
      type: 'string',
      group: 'content',
      description: 'The headline, as it appears on the page.',
      validation: (rule) => rule.required().max(120),
    }),
    defineField({
      name: 'slug',
      title: 'Slug',
      type: 'slug',
      group: 'content',
      description:
        'The web address of the article. Set it before the first publish — changing it later breaks links people already have.',
      options: {source: 'title', maxLength: 96},
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'kicker',
      title: 'Kicker',
      type: 'string',
      group: 'content',
      description: 'Optional. A short label above the headline, such as "Market note".',
      validation: (rule) => rule.max(48),
    }),
    defineField({
      name: 'excerpt',
      title: 'Excerpt',
      type: 'text',
      rows: 3,
      group: 'content',
      description: 'One or two sentences, shown wherever the article is listed.',
      validation: (rule) => rule.required().max(240),
    }),
    defineField({
      name: 'coverImage',
      title: 'Cover image',
      type: 'image',
      group: 'content',
      options: {hotspot: true},
      description: 'Shown on the article and on listings, and used when the link is shared.',
      fields: [
        defineField({
          name: 'alt',
          title: 'Alternative text',
          type: 'string',
          description: 'Describe the image for screen readers and for when it fails to load.',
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
      description: 'The article itself. The formatting on offer is what the site can render.',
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
      options: {list: CATEGORIES, layout: 'radio'},
      initialValue: DEFAULT_ARTICLE_CATEGORY,
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'publishedAt',
      title: 'Publication date',
      type: 'datetime',
      group: 'meta',
      description: 'The date shown on the article. Defaults to now.',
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
      title: 'Search title',
      type: 'string',
      group: 'seo',
      description: 'Optional. Leave empty to use the title above.',
      validation: (rule) =>
        rule.max(60).warning('Titles over 60 characters get truncated in search results.'),
    }),
    defineField({
      name: 'seoDescription',
      title: 'Search description',
      type: 'text',
      rows: 2,
      group: 'seo',
      description: 'Optional. Leave empty to use the excerpt.',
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
