import {Box, Button, Card, Stack, Text} from '@sanity/ui'
import {useCallback, useEffect, useRef, useState} from 'react'
import {useClient} from 'sanity'
const ID = 'integration.instagram'
const LABELS: Record<string,string> = {
  queued:'Waiting for the server to check Instagram', checking:'Checking Instagram',
  connected:'Instagram connected — account found', not_configured:'Instagram is not configured',
  invalid:'Instagram connection rejected — renew the connection',
  account_mismatch:'The connected account does not match a professional account',
  unavailable:'Instagram could not be checked. Try again later',
}
type Diagnostic = {_id:string;_rev:string;status:string;_updatedAt?:string;checkedAt?:string;lastSuccessfulAt?:string}
export function InstagramStatus() {
  const client=useClient({apiVersion:'2026-08-01'})
  const [value,setValue]=useState<Diagnostic|null>(null)
  const [error,setError]=useState('')
  const checking=useRef(false)
  const refresh=useCallback(async()=>{try{setValue((await client.getDocument<Diagnostic>(ID))??null)}catch{setError('Could not read the connection status.')}},[client])
  useEffect(()=>{
    void refresh()
    const sub=client.listen('*[_id == $id]',{id:ID}).subscribe({next:()=>void refresh(),error:()=>setError('Connection status updates paused. Refresh to check.')})
    return ()=>sub.unsubscribe()
  },[client,refresh])
  const check=async()=>{
    if(checking.current) return
    checking.current=true
    setError('')
    try {
      const existing=await client.getDocument<Diagnostic>(ID)
      if(existing) await client.patch(ID).ifRevisionId(existing._rev).set({status:'queued'}).commit()
      else await client.createIfNotExists({_id:ID,_type:'integrationStatus',status:'queued'})
      await refresh()
    }catch{setError('Could not request a check. Refresh and try again.')}
    finally{checking.current=false}
  }
  const pending=value?.status==='queued'||value?.status==='checking'
  const stale=Boolean(value?._updatedAt && Date.now()-Date.parse(value._updatedAt)>10*60*1000)
  return <Card padding={3} border radius={2}><Stack gap={3}>
    <Text size={1}>{value ? LABELS[value.status] || 'Connection not checked' : 'Instagram has not been checked yet'}</Text>
    <Text size={0} muted>Last successful check: {value?.lastSuccessfulAt ? new Date(value.lastSuccessfulAt).toLocaleString() : 'none'}. Manual material works independently of this connection.</Text>
    <Text size={0} muted>If renewal is needed, ask the administrator to reconnect the professional account through Meta and update the server connection. Never paste credentials here.</Text>
    {pending ? <Text size={0} muted>If this stays waiting, the server worker has not been activated or did not finish.</Text> : null}
    {error ? <Card padding={2} radius={2} role="alert" tone="critical"><Text size={0}>{error}</Text></Card> : null}
    <Box><Button text="Check Instagram connection" mode="ghost" onClick={check} disabled={pending&&!stale}/></Box>
  </Stack></Card>
}
