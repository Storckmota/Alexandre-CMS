import {createClient} from '@sanity/client'
import {documentEventHandler} from '@sanity/functions'
import {createHash} from 'node:crypto'

import {runInstagramDiagnostic} from '../../src/integrations/instagram-diagnostics.mjs'
import {createInstagramClient} from '../../src/integrations/instagram-client.mjs'
import {createArticleWriter} from '../../src/integrations/openai-article.mjs'
import {createImageDescriber} from '../../src/integrations/openai-vision.mjs'
import {createTranscriber} from '../../src/integrations/openai-transcribe.mjs'
import {createIngestionEffects} from '../../src/integrations/sanity-writer.mjs'
import {runIngestionJob} from '../../src/ingestion/pipeline.mjs'
import {autoPublishEnabled} from '../../src/ingestion/auto-publish.mjs'
import {safeLogger} from '../../src/ingestion/redact.mjs'

/**
 * The production trigger: a job enters `queued`, and this runs it.
 *
 * There is deliberately no logic here. It builds the same effects the terminal
 * worker builds, reads the job, and hands both to `runIngestionJob`. Every
 * rule — the lock, the idempotency, what counts as a retryable failure, the
 * refusal to touch a published article — lives in the pure core and is tested
 * there, so that "how it behaves in production" and "how it behaves when
 * someone runs it by hand" cannot drift apart.
 *
 * See sanity.blueprint.ts for the event filter, for why it is as narrow as it
 * is, and for what still has to be true before this can be deployed.
 */

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

export const handler = documentEventHandler<{_id: string}>(async ({context, event}) => {
  const logger = safeLogger(console)
  try {
  const id = event.data?._id

  if (!id) {
    logger.error('ingestion function: the event carried no document id')
    return
  }

  const client = createClient({
    apiVersion: '2026-08-01',
    ...context.clientOptions,
    // A function that reads a cached copy plans against stale data, and this
    // one is about to condition a write on the revision it read.
    useCdn: false,
    perspective: 'raw',
  })

  // The document is re-read here rather than taken from the event payload, and
  // that is the point of the projection being only `{_id}`: the claim is
  // conditioned on the revision that is actually stored right now, not on the
  // one that was current when the event was queued.
  const job = await client.getDocument(id)
  if (!job) {
    logger.warn(`ingestion ${id}: no such job`)
    return
  }

  if (job._type === 'integrationStatus') {
    await runInstagramDiagnostic({client, job})
    return
  }
  if (job._type !== 'articleIngestion') return

  const fetchImpl = globalThis.fetch
  const instagram = createInstagramClient({fetchImpl, logger})
  const transcriber = createTranscriber({fetchImpl, logger})
  const articleWriter = createArticleWriter({fetchImpl, logger})
  const imageDescriber = createImageDescriber({fetchImpl, logger})

  const result = await runIngestionJob({
    job,
    effects: createIngestionEffects({
      client,
      instagram,
      transcriber,
      articleWriter,
      imageDescriber,
      fetchImpl,
      logger,
    }),
    sha256,
    logger,
    options: {autoPublish: autoPublishEnabled(process.env)},
  })

  // One line per run. Nothing from the transcript, the article or a credential
  // reaches it — see src/ingestion/redact.mjs.
  logger.info(`ingestion ${id}: ${result.outcome}${result.status ? ` (${result.status})` : ''}`)
  } catch {
    // Never let the runtime serialize a client error containing headers or source data.
    logger.error("Ingestion infrastructure failed; check server configuration and job status.")
    throw new Error("Ingestion infrastructure failure (details withheld)")
  }
})
