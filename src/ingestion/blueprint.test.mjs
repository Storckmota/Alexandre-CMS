import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {parse,evaluate} from 'groq-js'
const source=await readFile(new URL('../../sanity.blueprint.ts',import.meta.url),'utf8')
const filter=source.match(/filter: '([^']+)'/)[1]
const matches=async value=>await (await evaluate(parse(filter),{root:value})).get()
test('Blueprint ingestion filter accepts queued jobs only',async()=>{
 assert.equal(await matches({_type:'articleIngestion',status:'queued'}),true)
 for(const status of ['fetching_source','transcribing','analyzing_media','generating','needs_input','needs_cover','ready_for_review','failed'])assert.equal(await matches({_type:'articleIngestion',status}),false)
})
test('Blueprint shares its worker only with the single diagnostic document',async()=>{
 assert.equal(await matches({_type:'integrationStatus',_id:'integration.instagram',status:'queued'}),true)
 assert.equal(await matches({_type:'integrationStatus',_id:'other',status:'queued'}),false)
 assert.equal(await matches({_type:'article',status:'queued'}),false)
})
test('Blueprint publication events exclude drafts',()=>{
 const deploy=source.slice(source.indexOf("name: 'article-deploy'"))
 assert.match(deploy,/on: \['create', 'update', 'publish', 'delete'\]/)
 assert.match(deploy,/integration\.publishing/)
 assert.match(deploy,/includeDrafts: false/)
})
