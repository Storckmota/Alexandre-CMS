/**
 * Test fixtures. Not a test file, so the runner ignores it.
 *
 * These payloads mirror the shape of the Instagram media edge. No request is
 * ever made against the real API in this project's tests.
 */

/** A raw media object as the platform would return it. */
export function rawMedia(overrides = {}) {
  return {
    id: '17912345678901234',
    caption: 'The vote over a 34-year landmark.',
    media_type: 'VIDEO',
    media_url: 'https://cdn.example.com/video.mp4?signed=1',
    thumbnail_url: 'https://cdn.example.com/thumb.jpg?signed=1',
    permalink: 'https://www.instagram.com/reel/Dal4KnxRo1k/',
    timestamp: '2026-08-01T14:03:00+0000',
    ...overrides,
  }
}

/**
 * An unpublished edit of a stored post.
 *
 * Sanity keeps it at the same id behind a `drafts.` prefix, holding a copy of
 * the whole document — machine fields included, which is exactly why the sync
 * has to keep it current.
 */
export function storedDraft(overrides = {}) {
  const published = storedPost(overrides)
  return {...published, _id: `drafts.${published._id.replace(/^drafts\./, '')}`}
}

/** A socialPost document as it would already exist in the dataset. */
export function storedPost(overrides = {}) {
  return {
    _id: 'social.instagram.17912345678901234',
    _type: 'socialPost',
    platform: 'instagram',
    externalId: '17912345678901234',
    mediaType: 'VIDEO',
    caption: 'The vote over a 34-year landmark.',
    permalink: 'https://www.instagram.com/reel/Dal4KnxRo1k/',
    publishedAt: '2026-08-01T14:03:00.000Z',
    cover: {asset: {_type: 'reference', _ref: 'image-abc123-640x1136-jpg'}},
    title: '',
    subtitle: '',
    featured: false,
    archived: false,
    ...overrides,
  }
}
