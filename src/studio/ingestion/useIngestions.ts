import {useCallback, useEffect, useMemo, useState} from 'react'
import {useClient} from 'sanity'

/**
 * The jobs the tool shows, kept current.
 *
 * A job document changes underneath the editor — a worker claims it, moves it
 * through three states and finishes it, all while the tool is open — so this
 * subscribes with `client.listen` rather than polling. The initial fetch is
 * separate because a listener only reports changes from the moment it opens,
 * and a tool that showed nothing until something moved would look broken.
 *
 * `liveEdit` on the job type is what makes this simple: there is one document
 * per job, so there is nothing to overlay and nothing to reconcile.
 */

export const INGESTIONS_QUERY = `*[_type == "articleIngestion"] | order(_createdAt desc)[0...30]{
  _id,
  _createdAt,
  _updatedAt,
  status,
  sourceType,
  instagramUrl,
  normalizedPermalink,
  sourceCaption,
  suppliedCaption,
  mediaAnalysis,
  suppliedTranscript,
  attempts,
  lockedAt,
  completedAt,
  publishedAt,
  attentionMessage,
  lastError,
  "articleId": articleRef._ref,
  "warnings": generation.warnings
}`

export interface IngestionWarning {
  kind?: string
  message?: string
}

export interface IngestionRow {
  _id: string
  _createdAt: string
  _updatedAt?: string
  status: string
  sourceType: string
  instagramUrl?: string
  normalizedPermalink?: string
  suppliedCaption?: string
  mediaAnalysis?: {altSuggestion?: string; warnings?: string[]}
  sourceCaption?: string
  suppliedTranscript?: string
  attempts?: number
  lockedAt?: string
  completedAt?: string
  publishedAt?: string
  attentionMessage?: string
  lastError?: {
    stage?: string
    code?: string
    message?: string
    retryable?: boolean
    occurredAt?: string
  }
  articleId?: string
  warnings?: IngestionWarning[]
}

export function useIngestions() {
  const client = useClient({apiVersion: '2026-08-01'})
  const [rows, setRows] = useState<IngestionRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setRows(await client.fetch<IngestionRow[]>(INGESTIONS_QUERY))
      setError(null)
    } catch (fetchError) {
      setError('Could not load the job list. Check the connection and refresh.')
    }
  }, [client])

  useEffect(() => {
    let live = true
    refresh()

    // Any change to any job re-reads the list. The list is thirty rows of
    // small fields; a targeted merge would be more code for no gain.
    const subscription = client
      .listen<IngestionRow>('*[_type == "articleIngestion"]', {}, {visibility: 'query'})
      .subscribe({
        next: () => {
          if (live) refresh()
        },
        error: () => {
          // A dropped listener is not worth an error banner: the list is still
          // correct as of its last read, and any action in the tool re-reads it.
        },
      })

    return () => {
      live = false
      subscription.unsubscribe()
    }
  }, [client, refresh])

  return useMemo(() => ({rows, error, refresh}), [rows, error, refresh])
}
