import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {runIngestionJob, OUTCOME} from './pipeline.mjs'
import {makeEffects, ingestionJob, instagramJob, TRANSCRIPT, attachedAudio, noSleep} from './fixtures.mjs'
import {buildIngestionDocument, validateSubmission} from './submission.mjs'
import {pickInputFields} from './ownership.mjs'
import {IngestionError} from './errors.mjs'
import {STATUS} from './states.mjs'
import {canRecover, requeuePatch} from './recovery.mjs'
const hash = s => createHash('sha256').update(s).digest('hex')
const run=(job,effects)=>runIngestionJob({job,effects,sha256:hash,sleep:noSleep})
const state=e=>Object.assign({},...e.calls.patchJob.map(c=>c.set))
test('manual caption is independent of Meta and is not stored as transcript',async()=>{
 const job=ingestionJob({suppliedTranscript:undefined,suppliedCaption:TRANSCRIPT})
 assert.equal(validateSubmission(pickInputFields(job)).ok,true)
 const e=makeEffects({fetchInstagramMedia:undefined})
 assert.equal((await run(job,e)).outcome,OUTCOME.COMPLETED)
 assert.equal(e.calls.fetchInstagramMedia.length,0)
 assert.equal(e.calls.transcribeMedia.length,0)
 assert.match(e.calls.generateArticle[0].input,/maintenance/)
 assert.equal(state(e).normalizedTranscript,undefined)
})
test('a manual reference and automatic link share the same normalized job identity',()=>{
 const link='https://www.instagram.com/reel/Dal4KnxRo1k/?utm_source=test'
 const manual=buildIngestionDocument(pickInputFields(ingestionJob({instagramUrl:link})),{random:'random-material'})
 const auto=buildIngestionDocument(pickInputFields(instagramJob({instagramUrl:link})))
 assert.equal(manual._id,auto._id)
 assert.equal(manual.instagramUrl,'https://www.instagram.com/reel/Dal4KnxRo1k/')
})
for(const [label,fields] of [['short caption',{suppliedCaption:'A nice room.'}],['image only',{}]]){
 test(label+' asks for context and never generates',async()=>{
  const job=ingestionJob({suppliedTranscript:undefined,...fields,preferredCover:{asset:{_ref:'image-editor-800x600-jpg'}}})
  assert.equal(validateSubmission(pickInputFields(job)).ok,false)
  const e=makeEffects()
  assert.equal((await run(job,e)).status,STATUS.INPUT_REQUIRED)
  assert.equal(e.calls.generateArticle.length,0)
 })
}
for(const unavailable of ['not found','not configured','API failure']){
 test('Instagram '+unavailable+' uses complete manual caption',async()=>{
  const overrides=unavailable==='not found'?{instagramMedia:null}:unavailable==='not configured'?{fetchInstagramMedia:undefined}:{fetchInstagramMedia:async()=>{throw new IngestionError('instagram_unavailable')}}
  const e=makeEffects(overrides)
  const result=await run(instagramJob({suppliedCaption:TRANSCRIPT}),e)
  assert.equal(result.outcome,OUTCOME.COMPLETED)
  assert.equal(state(e).instagramLookup,'not_found')
  assert.equal(e.calls.transcribeMedia.length,0)
 })
}
test('not found without manual source requests input',async()=>{
 const e=makeEffects({instagramMedia:null})
 assert.equal((await run(instagramJob(),e)).status,STATUS.INPUT_REQUIRED)
 assert.equal(e.calls.generateArticle.length,0)
})
test('manual transcript and cover outrank video and thumbnail',async()=>{
 const e=makeEffects()
 await run(instagramJob({suppliedTranscript:TRANSCRIPT,preferredCover:{asset:{_ref:'image-editor-800x600-jpg'},alt:'An empty room'}}),e)
 assert.equal(e.calls.transcribeMedia.length,0)
 assert.equal(e.calls.uploadImageFromUrl.length,0)
 assert.equal(e.calls.writeArticleDraft[0].document.coverImage.asset._ref,'image-editor-800x600-jpg')
})
test('video is transcribed; failed save retries reuse transcription, cover and generation',async()=>{
 const e=makeEffects({writeArticleDraft:async()=>{throw new IngestionError('write_failed')}})
 const job=instagramJob()
 assert.equal((await run(job,e)).status,STATUS.FAILED)
 const retry=makeEffects()
 const result=await run({...job,...state(e),status:STATUS.QUEUED},retry)
 assert.equal(result.outcome,OUTCOME.COMPLETED)
 assert.equal(e.calls.transcribeMedia[0].contentType,'video/mp4')
 assert.equal(retry.calls.transcribeMedia.length,0)
 assert.equal(retry.calls.generateArticle.length,0)
 assert.equal(retry.calls.uploadImageFromUrl.length,0)
 assert.equal(state(retry).generation.reusedGeneration,true)
})
test('changing attached audio invalidates its transcript checkpoint',async()=>{
 const e=makeEffects({generateThrows:new IngestionError('generation_failed')})
 const job=ingestionJob({suppliedTranscript:undefined,sourceMedia:[attachedAudio()]})
 await run(job,e)
 const retry=makeEffects()
 await run({...job,...state(e),status:STATUS.QUEUED,sourceMedia:[attachedAudio({asset:{_ref:'file-new-mp3'}})]},retry)
 assert.equal(retry.calls.transcribeMedia.length,1)
})
test('visual inference stays reviewable on job and never enters article input or alt',async()=>{
 const e=makeEffects()
 e.readImageAsset=async()=>({bytes:new Uint8Array([1]),contentType:'image/jpeg'})
 e.analyzeImage=async()=>({altSuggestion:'UNVERIFIED_LOCATION',visualElements:['UNVERIFIED_OWNER'],notes:[],warnings:['Check image']})
 await run(ingestionJob({analyzeMedia:true,preferredCover:{asset:{_ref:'image-editor-800x600-jpg'}}}),e)
 assert.equal(state(e).mediaAnalysis.altSuggestion,'UNVERIFIED_LOCATION')
 assert.doesNotMatch(e.calls.generateArticle[0].input,/UNVERIFIED/)
 assert.doesNotMatch(JSON.stringify(e.calls.writeArticleDraft[0].document),/UNVERIFIED/)
 assert.equal(e.calls.writeArticleDraft[0].document.coverImage.alt,undefined)
})
test('visual thumbnail analysis reads copied Sanity asset and stores no CDN URL',async()=>{
 const e=makeEffects()
 let read
 e.readImageAsset=async args=>{read=args.assetRef;return {bytes:new Uint8Array([1]),contentType:'image/jpeg'}}
 e.analyzeImage=async()=>({altSuggestion:null,visualElements:[],notes:[],warnings:[]})
 await run(instagramJob({analyzeMedia:true}),e)
 assert.equal(read,'image-uploaded123-640x1136-jpg')
 assert.doesNotMatch(JSON.stringify(state(e).mediaAnalysis),/https:|signed|cdninstagram/)
})
test('abandoned locks need 30 minutes and a valid timestamp; terminal jobs cannot be recovered',()=>{
 const now=Date.parse('2026-09-14T12:00:00Z')
 for(const lockedAt of ['invalid','2026-09-14T11:59:00Z',undefined])assert.equal(canRecover({status:STATUS.GENERATING,lockedAt},now),false)
 const job={_id:'job',_rev:'r1',status:STATUS.GENERATING,lockedAt:'2026-09-14T11:00:00Z'}
 assert.equal(canRecover(job,now),true)
 assert.equal(requeuePatch(job,{recover:true,now}).ifRevisionId,'r1')
 assert.throws(()=>requeuePatch({...job,status:STATUS.READY_FOR_REVIEW},{recover:true,now}))
})
test('a recorded published article is checked before contacting Meta',async()=>{
 const id='article.ingestion.fixed'
 const e=makeEffects({documents:[[id,{_id:id}]]})
 const result=await run(instagramJob({articleRef:{_ref:id}}),e)
 assert.equal(result.error.code,'article_already_published')
 assert.equal(e.calls.fetchInstagramMedia.length,0)
})

test('unconfigured article provider produces an actionable stored error',async()=>{
 const e=makeEffects({generateArticle:undefined})
 const result=await run(ingestionJob(),e)
 assert.equal(result.error.code,'generation_not_configured')
 assert.equal(e.calls.writeArticleDraft.length,0)
})

test('complete caption satisfies the source gate even with a short optional manual transcript',async()=>{
 const job=ingestionJob({suppliedCaption:TRANSCRIPT,suppliedTranscript:'Keep this observation.'})
 assert.equal(validateSubmission(pickInputFields(job)).ok,true)
 const e=makeEffects()
 assert.equal((await run(job,e)).outcome,OUTCOME.COMPLETED)
 assert.equal(e.calls.transcribeMedia.length,0)
 assert.match(e.calls.generateArticle[0].input,/Keep this observation/)
})
