import {defineBlueprint, defineDocumentFunction} from '@sanity/blueprints'

/**
 * The two things that must happen server-side, declared as Sanity Functions.
 *
 * ---------------------------------------------------------------------------
 * NOT DEPLOYED YET — read this before running `sanity blueprints deploy`
 * ---------------------------------------------------------------------------
 * Neither function has been deployed or executed. Two things have to be true
 * first, and only a person with the account open can establish them:
 *
 *   1. Functions must be available on this project's plan. The project is on
 *      the Free plan. If they are not included, nothing here is lost: the same
 *      core runs from `npm run ingest`, which is not gated by any of this.
 *   2. The secrets must exist as Function environment variables, which are a
 *      different store from `.env` and from GitHub Actions secrets:
 *
 *        npx sanity functions env add process-ingestion OPENAI_API_KEY <value>
 *        npx sanity functions env add process-ingestion OPENAI_ARTICLE_MODEL <value>
 *        npx sanity functions env add process-ingestion IG_ACCESS_TOKEN <value>
 *        npx sanity functions env add process-ingestion IG_USER_ID <value>
 *        npx sanity functions env add process-ingestion ARTICLE_AUTO_PUBLISH true
 *        npx sanity functions env add article-deploy VERCEL_DEPLOY_HOOK <value>
 *
 * A Sanity write token is NOT among them: a function is given one in
 * `context.clientOptions`, scoped to the project that triggered it.
 *
 * ---------------------------------------------------------------------------
 * Why the filters are this narrow
 * ---------------------------------------------------------------------------
 * A function that writes to the same documents it watches can trigger itself.
 * `process-ingestion` writes `status` on every step of a run, so a filter of
 * `_type == "articleIngestion"` alone would re-invoke it four times per job.
 *
 * The filter is therefore `status == "queued"` — the one status the pipeline
 * never writes. Its first act is to move the job out of `queued` under a
 * revision guard, so the second invocation of a race finds nothing to claim
 * and stops. See the claim step in src/ingestion/pipeline.mjs.
 *
 * `article-deploy` watches published articles only. Drafts are excluded, which
 * stops editor autosaves and pre-publication pipeline writes from starting a
 * build. A deterministic receipt makes each published revision trigger at
 * most one Deploy Hook call.
 */
export default defineBlueprint({
  resources: [
    defineDocumentFunction({
      name: 'process-ingestion',
      displayName: 'Process an article ingestion job',
      src: './functions/process-ingestion',
      // Hard lifetime: 15 minutes. Explicit lock recovery waits 30 minutes.
      timeout: 900,
      memory: 2,
      event: {
        // `create` for a job submitted from the Studio tool, `update` for one
        // an editor sent back to the queue with Try again.
        on: ['create', 'update'],
        // The narrow filter. `queued` is the only status the pipeline itself
        // never writes, so this cannot re-trigger on its own progress.
        filter: '(_type == "articleIngestion" || (_type == "integrationStatus" && _id == "integration.instagram")) && status == "queued"',
        projection: '{_id}',
        // Job documents are liveEdit — there is no draft of a job — so drafts
        // would only add noise.
        includeDrafts: false,
      },
    }),

    defineDocumentFunction({
      name: 'article-deploy',
      displayName: 'Rebuild the site when an article is published',
      src: './functions/article-deploy',
      timeout: 30,
      memory: 1,
      event: {
        // Create/update/publish/delete cover all published-document event
        // shapes emitted by the runtime. includeDrafts keeps draft autosaves
        // out; the Function's receipt deduplicates an article revision.
        on: ['create', 'update', 'publish', 'delete'],
        filter: '_type == "article" || (_type == "integrationStatus" && _id == "integration.publishing" && status == "queued")',
        projection: '{_id, _type, _rev, status}',
        includeDrafts: false,
      },
    }),
  ],
})
