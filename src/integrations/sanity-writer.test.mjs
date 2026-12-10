import test from 'node:test'
import assert from 'node:assert/strict'
import {createIngestionEffects} from './sanity-writer.mjs'
import {Patch, Transaction} from '@sanity/client'
function memoryClient(seed){
 let counter=0
 const docs=new Map(seed.map(d=>[d._id,structuredClone(d)]))
 const client={
  docs,
  getDocument:async id=>structuredClone(docs.get(id)),
  patch:id=>new Patch(id,{},client),
  transaction:()=>new Transaction([],client),
  async mutate(input,options={}){
   const ops=Array.isArray(input)?input:[input]
   const planned=new Map(docs)
   const touched=[]
   for(const op of ops){
    if(op.patch){
     const p=op.patch,d=planned.get(p.id)
     if(!d || p.ifRevisionID && p.ifRevisionID!==d._rev)throw Object.assign(new Error('revision conflict'),{statusCode:409})
     const next={...d,...p.set,_rev:'rev-'+ ++counter}
     for(const key of p.unset??[])delete next[key]
     planned.set(p.id,next);touched.push(next)
    }else if(op.create){
     if(planned.has(op.create._id))throw Object.assign(new Error('conflict'),{statusCode:409})
     const d={...op.create,_rev:'rev-'+ ++counter};planned.set(d._id,d);touched.push(d)
    }else if(op.delete){
     if(!planned.has(op.delete.id))throw Object.assign(new Error('not found'),{statusCode:404})
     planned.delete(op.delete.id);touched.push({_id:op.delete.id})
    }else throw Error('Unexpected mutation')
   }
   docs.clear()
   for(const [id,d]of planned)docs.set(id,d)
   return structuredClone(options.returnFirst===false || Array.isArray(input)?touched:touched[0])
  },
 }
 return client
}
const seed=()=>[{_id:'job',_type:'articleIngestion',_rev:'initial',status:'queued'}]
const claim=e=>e.claimJob({id:'job',ifRevisionId:'initial',set:{status:'fetching_source'}})
const draft={_id:'drafts.article.example',_type:'article',title:'Generated'}
test('real effects allow only one concurrent revision claim',async()=>{
 const c=memoryClient(seed()),a=createIngestionEffects({client:c}),b=createIngestionEffects({client:c})
 const result=await Promise.all([claim(a),claim(b)])
 assert.deepEqual(result,[true,false])
 assert.equal(await b.claimJob({id:'job',set:{status:'fetching_source'}}),false)
})
test('all progress patches are fenced after recovery',async()=>{
 const c=memoryClient(seed()),e=createIngestionEffects({client:c})
 await claim(e)
 await c.patch('job').set({status:'queued'}).commit()
 await assert.rejects(()=>e.patchJob({id:'job',set:{status:'generating'}}))
 assert.equal(c.docs.get('job').status,'queued')
})
test('draft creation and job lease are committed atomically',async()=>{
 const c=memoryClient(seed()),e=createIngestionEffects({client:c})
 await claim(e)
 await c.patch('job').set({status:'queued'}).commit()
 await assert.rejects(()=>e.writeArticleDraft({document:draft,jobId:'job'}))
 assert.equal(c.docs.has(draft._id),false)
})
test('human edits made during generation are protected',async()=>{
 const c=memoryClient([...seed(),{...draft,_rev:'human-rev',title:'Human'}]),e=createIngestionEffects({client:c})
 await claim(e)
 await assert.rejects(()=>e.writeArticleDraft({document:draft,jobId:'job',ifRevisionId:'old-rev'}))
 assert.equal(c.docs.get(draft._id).title,'Human')
})
test('published document is checked again immediately before writing',async()=>{
 const c=memoryClient([...seed(),{_id:'article.example',_rev:'published'}]),e=createIngestionEffects({client:c})
 await claim(e)
 await assert.rejects(()=>e.writeArticleDraft({document:draft,jobId:'job'}),e=>e.code==='article_already_published')
 assert.equal(c.docs.has(draft._id),false)
})
test('successful transaction returns own revisions and permits completion',async()=>{
 const c=memoryClient(seed()),e=createIngestionEffects({client:c})
 await claim(e)
 const written=await e.writeArticleDraft({document:draft,jobId:'job'})
 assert.equal(written.rev,c.docs.get(draft._id)._rev)
 await e.patchJob({id:'job',set:{status:'ready_for_review'}})
 assert.equal(c.docs.get('job').status,'ready_for_review')
})
test('publishing is one fenced transaction and is idempotent',async()=>{
 const c=memoryClient(seed()),e=createIngestionEffects({client:c})
 await claim(e)
 const written=await e.writeArticleDraft({document:draft,jobId:'job'})
 await e.publishArticle({
  document:draft,
  draftRevision:written.rev,
  jobId:'job',
  publishedId:'article.example',
  publishedAt:'2026-09-16T12:00:00.000Z',
  generation:{submissionRevision:'submission-1'},
 })
 assert.equal(c.docs.has(draft._id),false)
 assert.equal(c.docs.get('article.example').title,'Generated')
 assert.equal(c.docs.get('job').status,'published')
 assert.equal(c.docs.get('job').articleRef._ref,'article.example')
 await assert.rejects(
  ()=>e.publishArticle({document:draft,draftRevision:written.rev,jobId:'job',publishedId:'article.example'}),
  error=>error.code==='article_already_published',
 )
})
