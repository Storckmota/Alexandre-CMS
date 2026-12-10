import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'

import {decideAutoPublish,validateArticleForPublish} from './auto-publish.mjs'
import {generatedArticle,ingestionJob,makeEffects,noSleep} from './fixtures.mjs'
import {runIngestionJob} from './pipeline.mjs'
import {STATUS} from './states.mjs'

const hash=value=>createHash('sha256').update(value).digest('hex')
const cover={asset:{_ref:'image-cover-800x600-jpg'},alt:'A bright restaurant dining room'}
const run=(job,effects)=>runIngestionJob({job,effects,sha256:hash,sleep:noSleep,options:{autoPublish:true}})
const publishingStatus=['integration.publishing',{status:'connected',publishingConfigured:true}]

test('automatic publication happens once after every gate passes',async()=>{
  const effects=makeEffects({documents:[publishingStatus]})
  const job=ingestionJob({preferredCover:cover,submissionRevision:'submission-one'})
  const first=await run(job,effects)
  assert.equal(first.status,STATUS.PUBLISHED)
  assert.equal(effects.calls.publishArticle.length,1)
  const second=await run({...job,status:STATUS.QUEUED,articleRef:{_ref:first.articleId},generation:{articleRev:'article-rev-1',submissionRevision:'submission-one'}},effects)
  assert.equal(second.error.code,'article_already_published')
  assert.equal(effects.calls.publishArticle.length,1)
})

test('cover, alt, factual and editorial warning gates keep a draft unpublished',async()=>{
  for(const [label,job,generated,expected] of [
    ['cover',ingestionJob(),generatedArticle(),STATUS.NEEDS_COVER],
    ['alt',ingestionJob({preferredCover:{asset:{_ref:'image-cover-800x600-jpg'}}}),generatedArticle(),STATUS.NEEDS_COVER],
    ['warning',ingestionJob({preferredCover:cover}),generatedArticle({factualWarnings:['The date is unclear.']}),STATUS.NEEDS_ATTENTION],
    ['editorial warning',ingestionJob({preferredCover:cover}),generatedArticle({editorialWarnings:['The structure needs review.']}),STATUS.NEEDS_ATTENTION],
  ]){
    const effects=makeEffects({generated})
    const result=await run(job,effects)
    assert.equal(result.status,expected,label)
    assert.equal(effects.calls.publishArticle.length,0,label)
    assert.equal(effects.calls.writeArticleDraft.length,1,label)
  }
})

test('unresolved visual warnings keep a complete draft unpublished', () => {
  const job = ingestionJob({preferredCover: cover})
  const article = {
    title: 'Title',
    slug: {current: 'title'},
    excerpt: 'Excerpt',
    body: [{_type: 'block', children: [{_type: 'span', text: 'Body'}]}],
    category: 'market',
    outputLanguage: 'en',
    coverImage: cover,
    sourceUrl: job.instagramUrl,
    ingestionRef: {_ref: job._id},
  }
  const decision = decideAutoPublish({
    enabled: true,
    job,
    article,
    warnings: [],
    visualWarnings: ['The location cannot be verified from the image.'],
    publishingReady: true,
  })
  assert.equal(decision.publish, false)
  assert.equal(decision.status, STATUS.NEEDS_ATTENTION)
  assert.equal(decision.reason, 'visual-warnings')
})

test('schema-aligned gate rejects incomplete article data',()=>{
  const article={title:'Title',slug:{current:'title'},excerpt:'Excerpt',body:[],category:'market',outputLanguage:'en',coverImage:cover,sourceUrl:'https://www.instagram.com/reel/Dal4KnxRo1k/',ingestionRef:{_ref:'job'}}
  assert.equal(validateArticleForPublish(article).ok,false)
  const decision=decideAutoPublish({enabled:true,job:ingestionJob({preferredCover:cover}),article,warnings:[],publishingReady:true})
  assert.equal(decision.reason,'schema')
})

test('missing server-side publishing confirmation keeps the draft unpublished', async () => {
  const effects = makeEffects()
  const result = await run(
    ingestionJob({preferredCover: cover, submissionRevision: 'submission-one'}),
    effects,
  )
  assert.equal(result.status, STATUS.NEEDS_ATTENTION)
  assert.equal(effects.calls.publishArticle.length, 0)
  const finalPatch = effects.calls.patchJob.at(-1)
  assert.equal(finalPatch.set.attentionMessage, 'Publishing is not connected yet. Ask the administrator to check automation.')
})
