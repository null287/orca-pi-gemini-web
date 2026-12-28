import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {dirname, isAbsolute, join, resolve} from 'node:path'
import {readFile, writeFile, rename, unlink} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {cli,dir} from '../lib/paths.mjs'
import {readCache} from '../quota-plugin/src/quota.ts'
import {cacheFile,createPool} from './pool.mjs'

export {cli}
export function environment(path){
  if(!isAbsolute(path)||path.trim()!==path)throw Error('Invalid credential path')
  const env={...process.env}
  for(const key in env)if(/^(ORCA_|GEMINI_MCP_|NODE_OPTIONS$|NODE_PATH$)/i.test(key))delete env[key]
  env.GEMINI_MCP_HOME=dirname(path)
  env.GEMINI_MCP_AUTH_PATH=path
  return env
}

export async function openPool(script=cli){
  // The panel used to pass a CLI path. Only the project's pinned connector
  // may receive the credential path, even if settings contain another script.
  if(!isAbsolute(script)||resolve(script)!==cli)throw Error('Unexpected connector')
  const {createMcpAuthManager}=await import(pathToFileURL(join(dirname(cli),'auth.js')).href)
  return createPool({
    createMcpAuthManager:({authPath})=>createMcpAuthManager({authPath,env:environment(authPath)}),
    query:async path=>(await promisify(execFile)(process.execPath,[cli,'quota'],{
      env:environment(path),windowsHide:true,timeout:20000
    })).stdout
  })
}

export async function refresh(force=false,options={}){
  const pool=await openPool()
  try{return await pool.refresh({...options,force})}finally{pool.dispose()}
}

if(import.meta.main && process.argv[2]==='--collect'){
  let pool
  try{
    const args=process.argv.slice(3)
    const force=args.at(-1)==='--force'
    if(force)args.pop()
    if(args.length>1)throw Error('Unexpected arguments')
    pool=await openPool(args[0])
    console.log(JSON.stringify(await pool.refresh({force}),(key,value)=>key==='account'?undefined:value))
  }catch{process.exitCode=1}finally{pool?.dispose()}
}

export async function inspectQuota(runtime=dir){
  let web=null,pool
  try{
    const saved=readCache(JSON.parse(await readFile(cacheFile(runtime),'utf8')))
    if(saved?.pool){
      // On a live installation match each cached row against the current
      // identity, without refreshing a credential or requesting quota.
      const data=runtime===dir?await (pool=await openPool()).status():saved
      const {activeSlot,pool:rows}=data
      const {current,weekly,updatedAt}=rows[activeSlot-1]
      web={current,weekly,updatedAt,activeSlot,pool:rows}
    }
  }catch{/* No usable local snapshot. */}finally{pool?.dispose()}
  return {web}
}

export function alerts({web},previous){
  const notes=[]
  if(web?.current?.remaining<=10 || web?.weekly?.remaining<=10)
    notes.push('网页 Gemini 额度已到 10% 或以下，请按需手动切档。')
  return {state:previous,notes}
}
export function sendAlert(pi,n){
  pi.sendMessage({customType:'quota-alert',content:n,display:true},{triggerTurn:false})
}
export async function notify(pi){
  const {web}=await inspectQuota()
  if(!web)return
  const file=cacheFile(dir,'availability.json')
  const prev=await readFile(file,'utf8').then(JSON.parse).catch(()=>null)
  const {notes}=alerts({web})
  const account=web.pool[web.activeSlot-1].account
  const tmp=file+'.'+randomUUID()+'.tmp'
  try{
    await writeFile(tmp,JSON.stringify({account,low:!!notes.length}),{flag:'wx',mode:0o600})
    await rename(tmp,file)
  }finally{await unlink(tmp).catch(()=>{})}
  if(!prev?.low||prev.account!==account)for(const n of notes)sendAlert(pi,n)
}
