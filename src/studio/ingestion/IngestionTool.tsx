import {Badge,Box,Button,Card,Flex,Grid,Heading,Select,Spinner,Stack,Text,TextArea,TextInput} from '@sanity/ui'
import {useCallback,useMemo,useRef,useState,type ReactNode} from 'react'
import {useClient,useCurrentUser} from 'sanity'
import styled from 'styled-components'

import {ARTICLE_CATEGORIES} from '../../content/categories.mjs'
import {STATUS,canSupplement} from '../../ingestion/states.mjs'
import {canUseIngestion} from '../permissions'
import {SOURCE_TYPE,emptyForm,newSubmissionKey,submitIngestion,validateForm,type IngestionFormState} from './submit'
import {useIngestions,type IngestionRow} from './useIngestions'
import {InstagramStatus} from './InstagramStatus'

const CATEGORY_OPTIONS=ARTICLE_CATEGORIES.map(category=>({...category}))
const STALE_WAIT_MS=10*60*1000
const ResponsiveGrid=styled(Grid)`grid-template-columns:minmax(0,1fr);@media(min-width:64rem){grid-template-columns:minmax(0,3fr) minmax(20rem,2fr);}`
const Section=styled(Card)`background:#fff;border:1px solid #d9ded9;`
const ChoiceGrid=styled(Grid)`grid-template-columns:minmax(0,1fr);@media(min-width:42rem){grid-template-columns:repeat(2,minmax(0,1fr));}`
const Choice=styled.button<{$selected:boolean}>`appearance:none;text-align:left;width:100%;border-radius:10px;padding:18px;border:2px solid ${p=>p.$selected?'#0b4a32':'#d9ded9'};background:${p=>p.$selected?'#eceeeb':'#fff'};color:#191d1a;cursor:pointer;min-height:112px;&:focus-visible{outline:3px solid #b58a45;outline-offset:3px;}&:disabled{cursor:not-allowed;opacity:.6;}`
const FormFieldset=styled.fieldset`border:0;margin:0;padding:0;min-width:0;&:disabled{opacity:.72;}`

function FieldLabel({htmlFor,children}:{htmlFor:string;children:ReactNode}){return <label htmlFor={htmlFor}><Text size={1} weight="semibold">{children}</Text></label>}
function FieldError({id,message}:{id:string;message?:string}){return message?<Card id={id} padding={2} radius={2} role="alert" tone="critical"><Text size={0}>{message}</Text></Card>:null}
function Group({title,children}:{title:string;children:ReactNode}){return <Section padding={[4,5]} radius={3}><Stack gap={4}><Heading size={1}>{title}</Heading>{children}</Stack></Section>}
function queuedAt(row:IngestionRow){return Date.parse(row._updatedAt||row._createdAt)}

function humanStatus(row:IngestionRow){
  if(row.status===STATUS.PUBLISHED)return {label:'Published',tone:'positive' as const}
  if(row.status===STATUS.QUEUED){const stale=Date.now()-queuedAt(row)>STALE_WAIT_MS;return stale?{label:'Needs your attention',tone:'critical' as const}:{label:'Waiting',tone:'default' as const}}
  if(row.status===STATUS.FETCHING_SOURCE||row.status===STATUS.ANALYZING_MEDIA)return {label:'Collecting material',tone:'primary' as const}
  if(row.status===STATUS.TRANSCRIBING)return {label:'Transcribing',tone:'primary' as const}
  if(row.status===STATUS.GENERATING)return {label:'Writing article',tone:'primary' as const}
  if([STATUS.INPUT_REQUIRED,STATUS.LEGACY_INPUT_REQUIRED,STATUS.NEEDS_COVER,STATUS.NEEDS_ATTENTION,STATUS.READY_FOR_REVIEW].includes(row.status as never))return {label:'Needs your attention',tone:'caution' as const}
  return {label:'Could not process',tone:'critical' as const}
}
function sourceLabel(row:IngestionRow){const value=row.normalizedPermalink||row.instagramUrl||'Instagram post';return value.length>72?`${value.slice(0,69)}…`:value}
function actionMessage(row:IngestionRow){
  if(row.status===STATUS.QUEUED&&Date.now()-queuedAt(row)>STALE_WAIT_MS)return 'Processing service is not active. Contact the administrator.'
  if(row.attentionMessage)return row.attentionMessage
  if(row.status===STATUS.NEEDS_COVER)return 'Add a cover image and alternative text, then send again.'
  if(row.status===STATUS.INPUT_REQUIRED||row.status===STATUS.LEGACY_INPUT_REQUIRED)return 'Add a complete caption, transcript, or audio/video, then send again.'
  if(row.status===STATUS.READY_FOR_REVIEW)return 'Automatic publishing is off. An administrator can review this draft.'
  if(row.status===STATUS.FAILED)return row.lastError?.retryable?'A service was unavailable. Try sending again.':'Change the source material and send again.'
  return null
}

function JobRow({row,onFix,canWrite}:{row:IngestionRow;onFix:(row:IngestionRow)=>void;canWrite:boolean}){
  const status=humanStatus(row),message=actionMessage(row),fixable=canSupplement(row)
  return <Card padding={4} radius={3} shadow={1}><Stack gap={3}>
    <Flex align="center" gap={2} wrap="wrap"><Badge tone={status.tone}>{status.label}</Badge><Box flex={1}/><Text size={0} muted>{new Date(row.publishedAt||row._createdAt).toLocaleString()}</Text></Flex>
    <Text size={1}>{sourceLabel(row)}</Text>
    {message?<Card padding={3} radius={2} tone={status.tone==='critical'?'critical':'caution'} role="status"><Text size={1}>{message}</Text></Card>:null}
    {(row.warnings??[]).some(w=>w.kind==='factual')?<Card padding={3} radius={2} tone="caution"><Text size={1}>A factual detail needs review before publishing.</Text></Card>:null}
    {fixable&&canWrite?<Box><Button mode="ghost" tone="primary" text="Add material and send again" onClick={()=>onFix(row)}/></Box>:null}
  </Stack></Card>
}

export default function IngestionTool(){
  const client=useClient({apiVersion:'2026-08-01'}),user=useCurrentUser(),canWrite=canUseIngestion(user)
  const {rows,error:listError,refresh}=useIngestions()
  const [form,setForm]=useState<IngestionFormState>(()=>emptyForm(newSubmissionKey()))
  const [fieldErrors,setFieldErrors]=useState<Record<string,string>>({}),[busy,setBusy]=useState(false)
  const [notice,setNotice]=useState<{tone:'positive'|'caution'|'critical';text:string}|null>(null)
  const mediaInput=useRef<HTMLInputElement>(null),coverInput=useRef<HTMLInputElement>(null),sourceAnchor=useRef<HTMLDivElement>(null),submitting=useRef(false)
  const automatic=form.sourceType===SOURCE_TYPE.INSTAGRAM
  const set=useCallback(<K extends keyof IngestionFormState>(key:K,value:IngestionFormState[K])=>setForm(previous=>({...previous,[key]:value})),[])
  const reset=()=>{setForm(emptyForm(newSubmissionKey()));if(mediaInput.current)mediaInput.current.value='';if(coverInput.current)coverInput.current.value=''}
  const onSubmit=useCallback(async()=>{
    if(submitting.current||busy||!canWrite)return
    const {ok,errors}=validateForm(form)
    if(!ok){setFieldErrors(Object.fromEntries(errors.map(entry=>[entry.field,entry.message])));setNotice({tone:'critical',text:'Please correct the highlighted fields and send again.'});return}
    setFieldErrors({});submitting.current=true;setBusy(true);setNotice(null)
    try{const result=await submitIngestion(client,form);if(result.created){setNotice({tone:'positive',text:'Sent for processing.'});reset()}else if(result.updated){setNotice({tone:'positive',text:'New material added and sent for processing.'});reset()}else{setNotice({tone:'caution',text:'This article is already processing, complete, or unchanged. Nothing was overwritten.'})}await refresh()}
    catch{setNotice({tone:'critical',text:'It could not be sent. Check your access and connection, then try again.'})}
    finally{submitting.current=false;setBusy(false)}
  },[busy,canWrite,client,form,refresh])
  const onFix=(row:IngestionRow)=>{setForm(previous=>({...previous,sourceType:row.sourceType||SOURCE_TYPE.INSTAGRAM,instagramUrl:row.normalizedPermalink||row.instagramUrl||'',suppliedCaption:row.suppliedCaption||'',suppliedTranscript:row.suppliedTranscript||'',submissionKey:newSubmissionKey()}));const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;sourceAnchor.current?.scrollIntoView({behavior:reduced?'auto':'smooth',block:'start'})}
  const canSend=useMemo(()=>canWrite&&!busy,[busy,canWrite])

  return <Box padding={[3,4,5]} style={{maxWidth:1440,margin:'0 auto',minWidth:0,background:'#f5f6f3'}}><ResponsiveGrid gap={[4,5]}>
    <Stack gap={5} ref={sourceAnchor}>
      <Stack gap={2}><Heading size={2}>Create article</Heading><Text size={1} muted>Share the original Instagram post, add any material you have, and send it once. The server handles collection, writing, publication gates, and the site rebuild.</Text></Stack>
      {!canWrite?<Card padding={4} radius={3} tone="caution" role="alert"><Text size={1}>Your account has view-only access. Ask the project administrator for editing access.</Text></Card>:null}
      <InstagramStatus canWrite={canWrite}/>
      <FormFieldset disabled={!canWrite}>
        <Stack gap={5}>
          <Group title="1 — Source"><Stack gap={2}><FieldLabel htmlFor="instagram-url">Instagram post or Reel link</FieldLabel><TextInput id="instagram-url" value={form.instagramUrl} placeholder="https://www.instagram.com/reel/…" aria-invalid={Boolean(fieldErrors.instagramUrl)} aria-describedby={fieldErrors.instagramUrl?'instagram-url-error':'instagram-url-help'} onChange={e=>set('instagramUrl',e.currentTarget.value)} customValidity={fieldErrors.instagramUrl}/><FieldError id="instagram-url-error" message={fieldErrors.instagramUrl}/><Text id="instagram-url-help" size={0} muted>Required. Only links to a single Instagram post or Reel are accepted.</Text></Stack></Group>
          <Group title="2 — How should we collect the material?"><ChoiceGrid gap={3}>
            <Choice type="button" $selected={automatic} aria-pressed={automatic} onClick={()=>set('sourceType',SOURCE_TYPE.INSTAGRAM)}><Stack gap={2}><Text weight="semibold">Import from Instagram</Text><Text size={0}>Default. Finds the caption, media and thumbnail through the official integration for the connected professional account only.</Text></Stack></Choice>
            <Choice type="button" $selected={!automatic} aria-pressed={!automatic} onClick={()=>set('sourceType',SOURCE_TYPE.TRANSCRIPT)}><Stack gap={2}><Text weight="semibold">Use material I provide</Text><Text size={0}>Uses the caption, transcript, audio/video and cover you provide. A complete written or spoken source is required.</Text></Stack></Choice>
          </ChoiceGrid><Text size={0} muted>Automatic import does not scrape Instagram and cannot collect posts from third-party accounts.</Text></Group>
          <Group title={automatic?'3 — Add backup material':'3 — Additional material'}>
            <Stack gap={5}>
              <Stack gap={4}><Heading size={0}>Written material</Heading><Stack gap={2}><FieldLabel htmlFor="supplied-caption">Original caption {automatic?'(optional backup)':''}</FieldLabel><TextArea id="supplied-caption" rows={7} value={form.suppliedCaption} aria-invalid={Boolean(fieldErrors.suppliedCaption)} onChange={e=>set('suppliedCaption',e.currentTarget.value)}/><FieldError id="supplied-caption-error" message={fieldErrors.suppliedCaption}/><Text size={0} muted>For manual collection, paste the complete caption—not a short image label.</Text></Stack><Stack gap={2}><FieldLabel htmlFor="supplied-transcript">Transcript {automatic?'(optional backup)':''}</FieldLabel><TextArea id="supplied-transcript" rows={9} value={form.suppliedTranscript} aria-invalid={Boolean(fieldErrors.suppliedTranscript)} onChange={e=>set('suppliedTranscript',e.currentTarget.value)}/><FieldError id="supplied-transcript-error" message={fieldErrors.suppliedTranscript}/></Stack></Stack>
              <Stack gap={4}><Heading size={0}>Media</Heading><Stack gap={2}><FieldLabel htmlFor="source-media">Audio or video</FieldLabel><input id="source-media" ref={mediaInput} type="file" accept="audio/*,video/*" multiple onChange={e=>set('mediaFiles',Array.from(e.currentTarget.files??[]))}/><Text size={0} muted>Used for transcription when no transcript is pasted.</Text></Stack><Stack gap={2}><FieldLabel htmlFor="cover-image">Cover image</FieldLabel><input id="cover-image" ref={coverInput} type="file" accept="image/*" onChange={e=>set('coverFile',e.currentTarget.files?.[0]??null)}/>{form.coverFile?<><FieldLabel htmlFor="cover-alt">Cover alternative text</FieldLabel><TextInput id="cover-alt" value={form.coverAlt} onChange={e=>set('coverAlt',e.currentTarget.value)} placeholder="Describe the image for screen readers"/></>:null}</Stack></Stack>
              <Stack gap={4}><Heading size={0}>Article settings</Heading><Grid gridTemplateColumns={[1,2]} gap={3}><Stack gap={2}><FieldLabel htmlFor="requested-category">Category</FieldLabel><Select id="requested-category" value={form.requestedCategory} onChange={e=>set('requestedCategory',e.currentTarget.value)}>{CATEGORY_OPTIONS.map(category=><option key={category.value} value={category.value}>{category.title}</option>)}</Select></Stack><Stack gap={2}><FieldLabel htmlFor="output-language">Language</FieldLabel><TextInput id="output-language" value={form.outputLanguage} onChange={e=>set('outputLanguage',e.currentTarget.value)}/></Stack></Grid><Stack gap={2}><FieldLabel htmlFor="editorial-notes">Notes for this article</FieldLabel><TextArea id="editorial-notes" rows={3} value={form.editorialNotes} onChange={e=>set('editorialNotes',e.currentTarget.value)}/></Stack></Stack>
            </Stack>
          </Group>
          {notice?<Card aria-live="polite" padding={3} radius={2} role={notice.tone==='critical'?'alert':'status'} tone={notice.tone}><Text size={1}>{notice.text}</Text></Card>:null}
          <Flex align="center" gap={3}><Button text={busy?'Sending…':'Send for processing'} tone="primary" disabled={!canSend} onClick={onSubmit}/>{busy?<Spinner muted/>:null}</Flex>
        </Stack>
      </FormFieldset>
    </Stack>
    <Stack gap={3} style={{minWidth:0}}><Flex align="center"><Heading size={1}>Recent articles</Heading><Box flex={1}/><Button mode="bleed" text="Refresh" onClick={refresh}/></Flex>{listError?<Card padding={3} radius={2} tone="critical" role="alert"><Text size={1}>{listError}</Text></Card>:null}{rows===null?<Flex gap={2}><Spinner muted/><Text muted>Loading…</Text></Flex>:rows.length===0?<Card padding={4} radius={2}><Text muted>No articles yet.</Text></Card>:<Stack gap={3}>{rows.map(row=><JobRow key={row._id} row={row} onFix={onFix} canWrite={canWrite}/>)}</Stack>}</Stack>
  </ResponsiveGrid></Box>
}
