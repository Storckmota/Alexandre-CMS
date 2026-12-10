import {Box, Button, Card, Stack, Text} from '@sanity/ui'
import {useCallback, useEffect, useRef, useState} from 'react'
import {useClient} from 'sanity'

import {
  automationMessage,
  isAutomationCheckStale,
} from './automation-status.mjs'

const PROCESSING_ID = 'integration.instagram'
const PUBLISHING_ID = 'integration.publishing'

type Diagnostic = {_id:string;_rev:string;status:string;_updatedAt?:string;checkedAt?:string;processingServiceActive?:boolean;articleGenerationConfigured?:boolean;autoPublishEnabled?:boolean;publishingConfigured?:boolean}

export function InstagramStatus({canWrite}:{canWrite:boolean}) {
  const client=useClient({apiVersion:'2026-08-01'})
  const [values,setValues]=useState<Diagnostic[]>([])
  const [error,setError]=useState('')
  const checking=useRef(false)
  const refresh=useCallback(async()=>{try{setValues(await client.fetch(`*[_id in $ids]{_id,_rev,status,_updatedAt,checkedAt,processingServiceActive,articleGenerationConfigured,autoPublishEnabled,publishingConfigured}`,{ids:[PROCESSING_ID,PUBLISHING_ID]}));setError('')}catch{setError('Could not read automation status.')}},[client])
  useEffect(()=>{void refresh();const sub=client.listen('*[_id in $ids]',{ids:[PROCESSING_ID,PUBLISHING_ID]}).subscribe({next:()=>void refresh()});return()=>sub.unsubscribe()},[client,refresh])
  const processing=values.find(value=>value._id===PROCESSING_ID)??null
  const publishing=values.find(value=>value._id===PUBLISHING_ID)??null
  const message=automationMessage(processing,publishing)
  const pending=values.some(value=>value.status==='queued'&&!isAutomationCheckStale(value))
  const check=async()=>{if(checking.current||!canWrite)return;checking.current=true;setError('');try{for(const id of [PROCESSING_ID,PUBLISHING_ID]){const existing=await client.getDocument<Diagnostic>(id);if(existing)await client.patch(id).ifRevisionId(existing._rev).set({status:'queued'}).commit();else await client.createIfNotExists({_id:id,_type:'integrationStatus',status:'queued'})}await refresh()}catch{setError('Could not request an automation check. Refresh and try again.')}finally{checking.current=false}}
  return <Card padding={4} border radius={3} tone={message.tone as 'critical'|'caution'|'positive'}><Stack gap={3}>
    <Text size={1} weight="semibold">{message.text}</Text>
    <Text size={0} muted>Checks are performed by the server and never reveal credentials. Instagram is only marked connected after the official API confirms the professional account.</Text>
    {message.text==='Processing service is not active'?<Text size={0}>Contact the administrator.</Text>:null}
    {error?<Card padding={2} radius={2} role="alert" tone="critical"><Text size={0}>{error}</Text></Card>:null}
    <Box><Button text={pending?'Checking automation…':'Check automation'} mode="ghost" onClick={check} disabled={!canWrite||pending}/></Box>
  </Stack></Card>
}
