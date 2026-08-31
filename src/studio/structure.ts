import type {StructureResolver} from 'sanity/structure'

/**
 * What Alexander sees when the Studio opens.
 *
 *   Content
 *     Articles        -> write and publish
 *     Social Media    -> curate title / subtitle / featured / archived
 *
 * Two entries, no dashboards, no custom panes. The default list would show the
 * raw type names ("Article", "Social post") in whatever order the schema
 * happens to be in; this names them the way he thinks about them and fixes a
 * sensible ordering.
 */
export const structure: StructureResolver = (S) =>
  S.list()
    .title('Content')
    .items([
      S.listItem()
        .title('Articles')
        .id('articles')
        .child(
          S.documentTypeList('article')
            .title('Articles')
            .defaultOrdering([{field: 'publishedAt', direction: 'desc'}]),
        ),

      S.listItem()
        .title('Social Media')
        .id('socialPosts')
        .child(
          S.documentTypeList('socialPost')
            .title('Social Media')
            .defaultOrdering([{field: 'publishedAt', direction: 'desc'}]),
        ),
    ])
