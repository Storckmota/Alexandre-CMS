import assert from 'node:assert/strict'
import test from 'node:test'

import {emptyForm, submitIngestion} from './submit.ts'

test('submitting the same valid form creates exactly one job', async () => {
  const documents = new Map()
  let creates = 0
  const client = {
    getDocument: async (id) => documents.get(id),
    createIfNotExists: async (document) => {
      creates += 1
      if (!documents.has(document._id)) documents.set(document._id, document)
      return documents.get(document._id)
    },
    assets: {upload: async () => assert.fail('this fixture has no uploads')},
  }
  const form = emptyForm('stable-submission-key')
  form.sourceType = 'transcript'
  form.instagramUrl = 'https://www.instagram.com/reel/Dal4KnxRo1k/'
  form.suppliedTranscript = 'A sufficiently detailed source transcript. '.repeat(4)

  assert.equal((await submitIngestion(client, form)).created, true)
  assert.equal((await submitIngestion(client, form)).created, false)
  assert.equal(creates, 1)
  assert.equal(documents.size, 1)
})

function correctiveClient(existing) {
  const calls={uploads:0,patches:[]}
  return {
    calls,
    getDocument:async()=>structuredClone(existing),
    createIfNotExists:async()=>assert.fail('must not create a duplicate'),
    assets:{upload:async()=>{calls.uploads+=1;return {_id:'asset-new'}}},
    patch:id=>{
      const state={id,rev:null,set:null}
      return {
        ifRevisionId(rev){state.rev=rev;return this},
        set(value){state.set=value;return this},
        async commit(){calls.patches.push(state);return {_rev:'next'}},
      }
    },
  }
}

test('the same permalink complements a correctable job under a revision guard',async()=>{
  const existing={_id:'ingestion.ig-Dal4KnxRo1k',_rev:'current',status:'needs_input',sourceType:'instagram',requestedCategory:'market',outputLanguage:'en',analyzeMedia:false,attempts:2,generationCheckpoint:{keep:true}}
  const client=correctiveClient(existing)
  const form=emptyForm('new-submission-revision')
  form.sourceType='transcript'
  form.instagramUrl='https://www.instagram.com/reel/Dal4KnxRo1k/'
  form.suppliedTranscript='A sufficiently complete manual transcript. '.repeat(4)
  const result=await submitIngestion(client,form)
  assert.equal(result.updated,true)
  assert.equal(client.calls.patches.length,1)
  assert.equal(client.calls.patches[0].rev,'current')
  assert.equal(client.calls.patches[0].set.status,'queued')
  assert.equal(client.calls.patches[0].set.attempts,undefined)
  assert.equal(client.calls.patches[0].set.generationCheckpoint,undefined)
})

test('running, complete and published jobs are never overwritten or uploaded to',async()=>{
  for(const status of ['fetching_source','ready_for_review','published']){
    const client=correctiveClient({_id:'ingestion.ig-Dal4KnxRo1k',_rev:'current',status})
    const form=emptyForm('new-submission-revision')
    form.instagramUrl='https://www.instagram.com/reel/Dal4KnxRo1k/'
    form.suppliedTranscript='A sufficiently complete manual transcript. '.repeat(4)
    form.mediaFiles=[new File(['audio'],'source.mp3',{type:'audio/mpeg'})]
    const result=await submitIngestion(client,form)
    assert.equal(result.updated,false,status)
    assert.equal(client.calls.uploads,0,status)
    assert.equal(client.calls.patches.length,0,status)
  }
})
