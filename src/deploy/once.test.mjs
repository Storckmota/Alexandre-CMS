import assert from 'node:assert/strict'
import test from 'node:test'
import {claimDeployOnce} from './once.mjs'

test('duplicate publication delivery claims one deploy hook call',async()=>{
  const documents=new Map(),client={getDocument:async id=>documents.get(id),create:async doc=>{if(documents.has(doc._id))throw Object.assign(Error('conflict'),{statusCode:409});documents.set(doc._id,doc)}}
  const event={_id:'article.example',_rev:'revision-one'}
  assert.equal((await claimDeployOnce(client,event)).claimed,true)
  assert.equal((await claimDeployOnce(client,event)).claimed,false)
  assert.equal(documents.size,1)
})
