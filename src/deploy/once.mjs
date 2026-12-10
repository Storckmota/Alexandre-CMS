import {createHash} from 'node:crypto'

export function deployReceiptId(document) {
  const key=createHash('sha256').update(`${document?._id}:${document?._rev??'unknown'}`).digest('hex').slice(0,40)
  return `deployReceipt.${key}`
}

export async function claimDeployOnce(client,document,{now=()=>new Date()}={}) {
  const id=deployReceiptId(document)
  if(await client.getDocument(id))return {claimed:false,id}
  try{
    await client.create({_id:id,_type:'siteDeployReceipt',articleId:document._id,articleRevision:document._rev,claimedAt:now().toISOString()})
    return {claimed:true,id}
  }catch(error){if(error?.statusCode===409)return {claimed:false,id};throw error}
}
