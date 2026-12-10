import assert from 'node:assert/strict'
import test from 'node:test'
import {canUseIngestion} from './permissions.ts'

const user=(...names)=>({roles:names.map(name=>({name,title:name}))})
test('Viewer is blocked before uploads or submission',()=>assert.equal(canUseIngestion(user('viewer')),false))
test('Editor and Administrator can use ingestion',()=>{
  assert.equal(canUseIngestion(user('editor')),true)
  assert.equal(canUseIngestion(user('administrator')),true)
})
