import {readdir,readFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
try {process.loadEnvFile()} catch {}
const secretNames=['OPENAI_API_KEY','IG_ACCESS_TOKEN','VERCEL_DEPLOY_HOOK','SANITY_WRITE_TOKEN']
const secrets=secretNames.map(n=>process.env[n]).filter(v=>v&&v.length>=8)
const root=resolve(process.argv[2]||'dist')
let files=0
async function scan(dir){
 for(const entry of await readdir(dir,{withFileTypes:true})){
  const path=join(dir,entry.name)
  if(entry.isDirectory())await scan(path)
  else if(/\.(js|json|html|css|map)$/.test(entry.name)){
   const source=await readFile(path,'utf8');files++
   if(secrets.some(v=>source.includes(v))||source.includes('ARINGLEB_SERVER_SECRET_CANARY'))throw Error('Server credential found in built output (value withheld).')
  }
 }
}
await scan(root)
console.log('Bundle checked: '+files+' public files; no configured server secrets or test canary.')
