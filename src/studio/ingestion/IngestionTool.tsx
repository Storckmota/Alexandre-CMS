import {
  Badge,
  Box,
  Button,
  Card,
  Flex,
  Grid,
  Heading,
  Inline,
  Label,
  Radio,
  Select,
  Spinner,
  Stack,
  Text,
  TextArea,
  TextInput,
} from '@sanity/ui'
import {useCallback, useMemo, useRef, useState, type ReactNode} from 'react'
import {useClient, type Tool} from 'sanity'
import {IntentLink} from 'sanity/router'
import styled from 'styled-components'

import {ARTICLE_CATEGORIES} from '../../content/categories.mjs'
import {STATUS, canRequeue} from '../../ingestion/states.mjs'
import {STATUS_LABELS} from '../../../schemaTypes/articleIngestion'
import {
  SOURCE_TYPE,
  emptyForm,
  newSubmissionKey,
  submitIngestion,
  validateForm,
  type IngestionFormState,
} from './submit'
import {useIngestions, type IngestionRow} from './useIngestions'
import {InstagramStatus} from './InstagramStatus'
import {requeuePatch} from '../../ingestion/recovery.mjs'

/**
 * "Create article from social content" — the one screen Alexander uses.
 *
 * It does three things and nothing else: take a source, hand it to the queue,
 * and show what happened. Every rule about what a valid submission is lives in
 * src/ingestion/submission.mjs and is tested there; this file is the form
 * around it. The split is deliberate — a rule that only exists inside a React
 * component is a rule that can only be checked by clicking.
 *
 * What this screen deliberately cannot do:
 *
 *   - call Meta or OpenAI. It has no key for either. It writes a document and
 *     a server-side worker does the rest, which is what keeps those
 *     credentials out of a browser bundle.
 *   - publish anything. The job ends at a draft; a human opens it, reads it,
 *     fixes it and presses Publish.
 */

const CATEGORY_OPTIONS = ARTICLE_CATEGORIES.map((category) => ({...category}))

const ResponsiveGrid = styled(Grid)`
  grid-template-columns: minmax(0, 1fr);

  @media (min-width: 60rem) {
    grid-template-columns: minmax(0, 3fr) minmax(20rem, 2fr);
  }
`

function FieldLabel({htmlFor, children}: {htmlFor: string; children: ReactNode}) {
  return (
    <label htmlFor={htmlFor}>
      <Text size={1} weight="semibold">{children}</Text>
    </label>
  )
}

function FieldError({id, message}: {id: string; message?: string}) {
  return message ? (
    <Card id={id} padding={2} radius={2} role="alert" tone="critical">
      <Text size={0}>{message}</Text>
    </Card>
  ) : null
}

/** Which badge tone a status deserves, at a glance across the list. */
function toneFor(status: string): 'primary' | 'positive' | 'caution' | 'critical' | 'default' {
  if (status === STATUS.READY_FOR_REVIEW) return 'positive'
  if (status === STATUS.FAILED) return 'critical'
  if (status === STATUS.NEEDS_COVER || status === STATUS.INPUT_REQUIRED) return 'caution'
  if (status === STATUS.QUEUED) return 'default'
  return 'primary'
}

function describeSource(row: IngestionRow): string {
  const raw =
    row.sourceType === SOURCE_TYPE.INSTAGRAM
      ? row.normalizedPermalink || row.instagramUrl || 'Instagram link'
      : row.suppliedCaption || row.sourceCaption || row.suppliedTranscript || 'Manual material'
  const firstLine = String(raw).split('\n')[0].trim()
  return firstLine.length > 80 ? `${firstLine.slice(0, 77).trimEnd()}…` : firstLine
}

/** The Studio addresses a document by its published id and shows the draft. */
function publishedIdOf(id: string): string {
  return id.startsWith('drafts.') ? id.slice('drafts.'.length) : id
}

function friendlyJobError(row: IngestionRow): string {
  if (row.lastError?.retryable) {
    return 'Processing paused because a service or connection was unavailable. Try again.'
  }
  return 'This material needs a change before it can be processed. Check the source and submit it again.'
}

function JobRow({
  row,
  onRetry,
  showAdminLinks,
}: {
  row: IngestionRow
  onRetry: (row: IngestionRow) => void
  showAdminLinks: boolean
}) {
  const retryable = canRequeue(row)
  const warnings = row.warnings ?? []

  return (
    <Card padding={3} radius={2} shadow={1} tone={row.status === STATUS.FAILED ? 'critical' : undefined}>
      <Stack gap={3}>
        <Flex align="center" gap={2} wrap="wrap">
          <Badge tone={toneFor(row.status)}>{STATUS_LABELS[row.status] ?? row.status}</Badge>
          <Text size={1} muted>
            {row.sourceType === SOURCE_TYPE.INSTAGRAM ? 'Instagram' : 'Manual material'}
          </Text>
          <Box flex={1} />
          <Text size={1} muted>
            {new Date(row._createdAt).toLocaleString()}
          </Text>
        </Flex>

        <Text size={1}>{describeSource(row)}</Text>

        {row.lastError?.message ? (
          <Card padding={3} radius={2} tone="critical" role="alert">
            <Stack gap={2}>
              <Text size={1}>{friendlyJobError(row)}</Text>
              {!row.lastError.retryable ? (
                <Text size={0} muted>
                  Trying again would fail the same way. Change the source first.
                </Text>
              ) : null}
            </Stack>
          </Card>
        ) : null}

        {warnings.length > 0 ? (
          <Card padding={3} radius={2} tone="caution" role="status">
            <Stack gap={2}>
              <Label size={0}>Check these before publishing</Label>
              {warnings.map((warning, index) => (
                <Text key={index} size={1}>
                  {warning.kind === 'factual' ? 'Check: ' : 'Note: '}
                  {warning.message}
                </Text>
              ))}
            </Stack>
          </Card>
        ) : null}

        {row.mediaAnalysis ? <Card padding={3} radius={2} tone="caution"><Stack gap={2}><Label>Image suggestions — review before use</Label><Text size={1}>{row.mediaAnalysis.altSuggestion || 'No safe alternative text suggested.'}</Text>{(row.mediaAnalysis.warnings || []).map((text,index)=><Text key={index} size={0}>{text}</Text>)}</Stack></Card> : null}

        <Inline gap={2}>
          {showAdminLinks && row.articleId && (row.status === STATUS.READY_FOR_REVIEW || row.status === STATUS.NEEDS_COVER) ? (
            <IntentLink
              intent="edit"
              params={{id: publishedIdOf(row.articleId), type: 'article'}}
              style={{textDecoration: 'none'}}
            >
              <Button mode="ghost" text="Open the draft" fontSize={1} padding={2} as="span" />
            </IntentLink>
          ) : null}
          {retryable ? (
            <Button
              mode="ghost"
              tone="primary"
              fontSize={1}
              padding={2}
              text="Try again"
              onClick={() => onRetry(row)}
            />
          ) : null}
          {showAdminLinks ? (
            <IntentLink
              intent="edit"
              params={{id: row._id, type: 'articleIngestion'}}
              style={{textDecoration: 'none'}}
            >
              <Button mode="bleed" text="Details" fontSize={1} padding={2} as="span" />
            </IntentLink>
          ) : null}
          {showAdminLinks && typeof row.attempts === 'number' && row.attempts > 1 ? (
            <Text size={0} muted>
              {row.attempts} attempts
            </Text>
          ) : null}
        </Inline>
      </Stack>
    </Card>
  )
}

export default function IngestionTool({tool}: {tool: Tool<{mode: 'client' | 'admin'}>}) {
  const client = useClient({apiVersion: '2026-08-01'})
  const {rows, error: listError, refresh} = useIngestions()

  const [form, setForm] = useState<IngestionFormState>(() => emptyForm(newSubmissionKey()))
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{tone: 'positive' | 'caution' | 'critical'; text: string} | null>(
    null,
  )
  const mediaInput = useRef<HTMLInputElement>(null)
  const coverInput = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)

  const isInstagram = form.sourceType === SOURCE_TYPE.INSTAGRAM
  const showAdminLinks = tool.options?.mode === 'admin'
  const set = useCallback(
    <K extends keyof IngestionFormState>(key: K, value: IngestionFormState[K]) => {
      setForm((previous) => ({...previous, [key]: value}))
    },
    [],
  )

  const onSubmit = useCallback(async () => {
    // Guarded three ways, because each catches a different accident: this flag
    // catches the second click, the disabled button catches most of them
    // before they happen, and the derived document id makes even a click that
    // gets through land on the same document.
    if (submitting.current || busy) return

    const {ok, errors} = validateForm(form)
    if (!ok) {
      setFieldErrors(Object.fromEntries(errors.map((entry) => [entry.field, entry.message])))
      setNotice({tone: 'critical', text: 'Please correct the highlighted fields and send again.'})
      return
    }

    setFieldErrors({})
    submitting.current = true
    setBusy(true)
    setNotice(null)
    try {
      const {created} = await submitIngestion(client, form)
      setNotice(
        created
          ? {tone: 'positive', text: 'Sent for processing. It will appear on the right.'}
          : {
              tone: 'caution',
              text: 'That source already has a job — it is in the list rather than started again.',
            },
      )
      if (created) {
        setForm(emptyForm(newSubmissionKey()))
        if (mediaInput.current) mediaInput.current.value = ''
        if (coverInput.current) coverInput.current.value = ''
      }
      await refresh()
    } catch (submitError) {
      setNotice({
        tone: 'critical',
        text: 'It could not be sent. Check the connection and try again.',
      })
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }, [busy, client, form, refresh])

  const onRetry = useCallback(
    async (row: IngestionRow) => {
      if (!canRequeue(row)) return
      try {
        const current = await client.getDocument(row._id)
        const patch = requeuePatch(current)
        await client.patch(row._id).ifRevisionId(patch.ifRevisionId).set(patch.set).unset(patch.unset).commit()
        await refresh()
      } catch (retryError) {
        setNotice({
          tone: 'critical',
          text: 'It could not be re-queued. Refresh the job and try again.',
        })
      }
    },
    [client, refresh],
  )

  const canSend = useMemo(() => !busy, [busy])

  return (
    <Box padding={[2, 3, 4]} style={{maxWidth: 1400, margin: '0 auto', minWidth: 0}}>
      <ResponsiveGrid gap={[3, 4]}>
        {/* ------------------------------------------------------------- form */}
        <Card padding={[3, 4]} radius={3} shadow={1} style={{minWidth: 0}}>
          <Stack gap={4}>
            <Stack gap={2}>
              <Heading size={2}>Create article</Heading>
              <Text size={1} muted>
                Send an Instagram link or your own caption, transcript and media. Follow its
                processing status in Recent jobs. Nothing is published automatically.
              </Text>
            </Stack>

            <Stack gap={3}>
              <Label size={1}>Starting from</Label>
              <Flex gap={4}>
                <Flex align="center" gap={2} as="label">
                  <Radio
                    name="sourceType"
                    checked={!isInstagram}
                    onChange={() => set('sourceType', SOURCE_TYPE.TRANSCRIPT)}
                  />
                  <Text size={1}>Manual material</Text>
                </Flex>
                <Flex align="center" gap={2} as="label">
                  <Radio
                    name="sourceType"
                    checked={isInstagram}
                    onChange={() => set('sourceType', SOURCE_TYPE.INSTAGRAM)}
                  />
                  <Text size={1}>Instagram automatically</Text>
                </Flex>
              </Flex>
            </Stack>

            <InstagramStatus />
            <Stack gap={2}>
                <FieldLabel htmlFor="instagram-url">{isInstagram ? 'Instagram link' : 'Original Instagram link (optional reference)'}</FieldLabel>
                <TextInput
                  aria-describedby={fieldErrors.instagramUrl ? 'instagram-url-error' : undefined}
                  aria-invalid={Boolean(fieldErrors.instagramUrl)}
                  id="instagram-url"
                  value={form.instagramUrl}
                  placeholder="https://www.instagram.com/reel/…"
                  onChange={(event) => set('instagramUrl', event.currentTarget.value)}
                  customValidity={fieldErrors.instagramUrl}
                />
                <FieldError id="instagram-url-error" message={fieldErrors.instagramUrl} />
                <Text size={0} muted>
                  It must belong to the connected professional account. Nothing is scraped: the post
                  is looked up through Instagram’s own API.
                </Text>
              </Stack>
            <Stack gap={2}>
              <FieldLabel htmlFor="supplied-caption">Original caption (optional)</FieldLabel>
              <TextArea aria-describedby={fieldErrors.suppliedCaption ? 'supplied-caption-error' : undefined} aria-invalid={Boolean(fieldErrors.suppliedCaption)} id="supplied-caption" rows={6} value={form.suppliedCaption} onChange={(event) => set('suppliedCaption', event.currentTarget.value)} customValidity={fieldErrors.suppliedCaption}/>
              <FieldError id="supplied-caption-error" message={fieldErrors.suppliedCaption} />
              <Text size={0} muted>Paste Alexander’s full written caption. A short label and an image need more context.</Text>
            </Stack>

            <Stack gap={2}>
              <FieldLabel htmlFor="supplied-transcript">{isInstagram ? 'Transcript (optional)' : 'Transcript'}</FieldLabel>
              <TextArea
                aria-describedby={fieldErrors.suppliedTranscript ? 'supplied-transcript-error' : undefined}
                aria-invalid={Boolean(fieldErrors.suppliedTranscript)}
                id="supplied-transcript"
                rows={10}
                value={form.suppliedTranscript}
                placeholder="Paste what Alexander said, in his own words."
                onChange={(event) => set('suppliedTranscript', event.currentTarget.value)}
                customValidity={fieldErrors.suppliedTranscript}
              />
              <FieldError id="supplied-transcript-error" message={fieldErrors.suppliedTranscript} />
              <Text size={0} muted>
                When this is filled in it is used as written — nothing is re-transcribed, and no
                facts are added to it.
              </Text>
            </Stack>

            <Stack gap={2}>
              <FieldLabel htmlFor="source-media">Audio or video</FieldLabel>
              <input
                id="source-media"
                ref={mediaInput}
                type="file"
                accept="audio/*,video/*"
                onChange={(event) => set('mediaFiles', Array.from(event.currentTarget.files ?? []))}
              />
              <Text size={0} muted>
                Optional. Transcribed only when no transcript was pasted.
              </Text>
            </Stack>

            <Stack gap={2}>
              <FieldLabel htmlFor="cover-image">Cover image</FieldLabel>
              <input
                id="cover-image"
                ref={coverInput}
                type="file"
                accept="image/*"
                onChange={(event) => set('coverFile', event.currentTarget.files?.[0] ?? null)}
              />
              {form.coverFile ? (
                <Stack gap={2}>
                  <FieldLabel htmlFor="cover-alt">Cover alternative text</FieldLabel>
                  <TextInput
                    id="cover-alt"
                    value={form.coverAlt}
                    placeholder="Describe the image, for screen readers"
                    onChange={(event) => set('coverAlt', event.currentTarget.value)}
                  />
                </Stack>
              ) : null}
              <Text size={0} muted>
                Optional. A reel brings its own thumbnail; with neither, the draft is written anyway
                and the job says a cover is still needed.
              </Text>
            </Stack>

            <Flex as="label" gap={2} align="center"><input type="checkbox" checked={form.analyzeMedia} onChange={(event) => set('analyzeMedia', event.currentTarget.checked)} /><Text size={1}>Suggest image descriptions for review (optional)</Text></Flex>

            <Grid gridTemplateColumns={[1, 2]} gap={3}>
              <Stack gap={2}>
                <FieldLabel htmlFor="requested-category">Category</FieldLabel>
                <Select
                  aria-describedby={fieldErrors.requestedCategory ? 'requested-category-error' : undefined}
                  aria-invalid={Boolean(fieldErrors.requestedCategory)}
                  id="requested-category"
                  value={form.requestedCategory}
                  onChange={(event) => set('requestedCategory', event.currentTarget.value)}
                >
                  {CATEGORY_OPTIONS.map((category) => (
                    <option key={category.value} value={category.value}>
                      {category.title}
                    </option>
                  ))}
                </Select>
                <FieldError id="requested-category-error" message={fieldErrors.requestedCategory} />
              </Stack>
              <Stack gap={2}>
                <FieldLabel htmlFor="output-language">Language</FieldLabel>
                <TextInput
                  aria-describedby={fieldErrors.outputLanguage ? 'output-language-error' : undefined}
                  aria-invalid={Boolean(fieldErrors.outputLanguage)}
                  id="output-language"
                  value={form.outputLanguage}
                  onChange={(event) => set('outputLanguage', event.currentTarget.value)}
                  customValidity={fieldErrors.outputLanguage}
                />
                <FieldError id="output-language-error" message={fieldErrors.outputLanguage} />
              </Stack>
            </Grid>

            <Stack gap={2}>
              <FieldLabel htmlFor="editorial-notes">Notes for this article</FieldLabel>
              <TextArea
                id="editorial-notes"
                rows={3}
                value={form.editorialNotes}
                placeholder="What to emphasise, what to leave out."
                onChange={(event) => set('editorialNotes', event.currentTarget.value)}
              />
              <Text size={0} muted>
                Guidance for how it is written — not facts to add.
              </Text>
            </Stack>

            {notice ? (
              <Card
                aria-live="polite"
                padding={3}
                radius={2}
                role={notice.tone === 'critical' ? 'alert' : 'status'}
                tone={notice.tone}
              >
                <Text size={1}>{notice.text}</Text>
              </Card>
            ) : null}

            <Flex align="center" gap={3}>
              <Button
                text={busy ? 'Sending…' : 'Send for processing'}
                tone="primary"
                disabled={!canSend}
                onClick={onSubmit}
              />
              {busy ? <Spinner muted /> : null}
            </Flex>
          </Stack>
        </Card>

        {/* ------------------------------------------------------------- list */}
        <Stack gap={3} style={{minWidth: 0}}>
          <Flex align="center">
            <Heading size={1}>Recent jobs</Heading>
            <Box flex={1} />
            <Button mode="bleed" fontSize={1} padding={2} text="Refresh" onClick={refresh} />
          </Flex>

          {listError ? (
            <Card padding={3} radius={2} tone="critical" role="alert">
              <Text size={1}>{listError}</Text>
            </Card>
          ) : null}

          {rows === null ? (
            <Flex align="center" gap={2}>
              <Spinner muted />
              <Text size={1} muted>
                Loading…
              </Text>
            </Flex>
          ) : rows.length === 0 ? (
            <Card padding={4} radius={2} tone="transparent">
              <Text size={1} muted>
                Nothing yet. The first job you send appears here.
              </Text>
            </Card>
          ) : (
            <Stack gap={3}>
              {rows.map((row) => (
                <JobRow key={row._id} row={row} onRetry={onRetry} showAdminLinks={showAdminLinks} />
              ))}
            </Stack>
          )}
        </Stack>
      </ResponsiveGrid>
    </Box>
  )
}
