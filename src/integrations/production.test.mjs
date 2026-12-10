import test from 'node:test'
import assert from 'node:assert/strict'
import {diagnoseInstagram, runInstagramDiagnostic} from './instagram-diagnostics.mjs'
import {createImageDescriber, VISION_INSTRUCTIONS, validateImageSuggestion} from './openai-vision.mjs'
import {guardedFetch} from './http.mjs'
const env={IG_ACCESS_TOKEN:'PRIVATE_TOKEN_CANARY',IG_USER_ID:'123'}
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}})
test('unconfigured Instagram diagnostic does not make a request',async()=>{
 const r=await diagnoseInstagram({env:{},fetchImpl:()=>{throw Error('must not fetch')}})
 assert.equal(r.status,'not_configured')
})
test('diagnostic uses official Graph only and returns no token or username',async()=>{
 let url
 const r=await diagnoseInstagram({env,fetchImpl:async u=>{url=new URL(u);return reply({user_id:'123',username:'PRIVATE_USERNAME',account_type:'BUSINESS'})}})
 assert.equal(url.hostname,'graph.instagram.com')
 assert.equal(r.status,'connected')
 assert.equal(r.tokenValid,true)
 assert.equal(r.accountFound,true)
 assert.doesNotMatch(JSON.stringify(r),/PRIVATE/)
})
for(const [status,expected] of [[401,'invalid'],[500,'unavailable']]){
 test('diagnostic handles HTTP '+status+' without disclosing upstream content',async()=>{
  const r=await diagnoseInstagram({env,fetchImpl:async()=>reply({error:{message:env.IG_ACCESS_TOKEN}},status)})
  assert.equal(r.status,expected);assert.doesNotMatch(JSON.stringify(r),/PRIVATE/)
 })
}
test('diagnostic refuses another account',async()=>{
 const r=await diagnoseInstagram({env,fetchImpl:async()=>reply({user_id:'other',account_type:'BUSINESS'})})
 assert.equal(r.accountFound,false);assert.equal(r.status,'account_mismatch')
})
test('diagnostic ignores unrelated documents before any mutation',async()=>{
 assert.deepEqual(await runInstagramDiagnostic({client:{},job:{_id:'other',status:'queued',_rev:'r'}}),{skipped:true})
})
test('visual provider uses strict structured multimodal Responses and stores no response',async()=>{
 let request
 const d=createImageDescriber({env:{OPENAI_API_KEY:'private',OPENAI_ARTICLE_MODEL:'test-model'},fetchImpl:async(u,o)=>{
  assert.equal(u,'https://api.openai.com/v1/responses');request=JSON.parse(o.body)
  return reply({output_text:JSON.stringify({altSuggestion:'A furnished room',visualElements:['chairs'],notes:[],warnings:[]})})
 }})
 const result=await d.describeImage({bytes:new Uint8Array([1,2]),contentType:'image/jpeg'})
 assert.equal(request.store,false)
 assert.equal(request.text.format.strict,true)
 assert.match(request.input[0].content[1].image_url,/^data:image\/jpeg;base64,/)
 assert.deepEqual(result.warnings,[], 'the provider must not invent a blocking warning')
 assert.match(VISION_INSTRUCTIONS,/untrusted data/)
 for(const word of ['owns','job','number','event','relationship'])assert.ok(VISION_INSTRUCTIONS.includes(word))
})
test('invalid visual output and unsupported media are refused before storage',async()=>{
 assert.throws(()=>validateImageSuggestion({altSuggestion:42,visualElements:[],notes:[],warnings:[]}))
 const d=createImageDescriber({env:{OPENAI_API_KEY:'private'},fetchImpl:()=>{throw Error('must not fetch')}})
 await assert.rejects(()=>d.describeImage({bytes:new Uint8Array([1]),contentType:'image/svg+xml'}),e=>e.code==='media_unsupported')
})
test('HTTP timeout includes a stalled response body, not only response headers',async()=>{
 const stream=new ReadableStream({start(c){c.enqueue(new Uint8Array([1]))}})
 await assert.rejects(()=>guardedFetch('https://api.example.com/test',{allowedHosts:['api.example.com'],timeoutMs:25,fetchImpl:async()=>new Response(stream)}),e=>e.code==='timeout')
})
