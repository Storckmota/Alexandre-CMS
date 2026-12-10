import {readInstagramConfig, buildGraphUrl, GRAPH_HOST} from './instagram-auth.mjs'
import {guardedFetch} from './http.mjs'
export const DIAGNOSTIC_ID = 'integration.instagram'
export async function diagnoseInstagram({env=process.env,fetchImpl=globalThis.fetch,now=()=>new Date()}={}) {
  const config=readInstagramConfig(env)
  const base={configured:config.configured,tokenValid:false,accountFound:false,checkedAt:now().toISOString()}
  if(!config.configured)return {...base,status:'not_configured'}
  try {
    const response=await guardedFetch(buildGraphUrl({config,path:'me',params:{fields:'user_id,username,account_type'}}),{allowedHosts:[GRAPH_HOST],fetchImpl})
    const body=await response.json()
    if(!response.ok) return {...base,status:[400,401,403].includes(response.status)?'invalid':'unavailable'}
    const matches=String(body.user_id || body.id || '')===String(config.userId)
    const professional=['BUSINESS','MEDIA_CREATOR','CREATOR'].includes(body.account_type)
    return {...base,tokenValid:true,accountFound:matches&&professional,status:matches&&professional?'connected':'account_mismatch'}
  } catch {return {...base,status:'unavailable'}}
}
export async function runInstagramDiagnostic({client,job,...options}) {
  if(job?._id!==DIAGNOSTIC_ID||job.status!=='queued'||!job._rev)return {skipped:true}
  let claimed
  try {claimed=await client.patch(job._id).ifRevisionId(job._rev).set({status:'checking'}).commit()}
  catch(error){if(error?.statusCode===409)return {skipped:true};throw error}
  const result={
    ...(await diagnoseInstagram(options)),
    processingServiceActive:true,
    articleGenerationConfigured:Boolean((options.env ?? process.env).OPENAI_API_KEY),
    autoPublishEnabled:(options.env ?? process.env).ARTICLE_AUTO_PUBLISH==='true',
  }
  await client.patch(job._id).ifRevisionId(claimed._rev).set({
    ...result,...(result.status==='connected'?{lastSuccessfulAt:result.checkedAt}:{}),
  }).commit()
  return result
}
