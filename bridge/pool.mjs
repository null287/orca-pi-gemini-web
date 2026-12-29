import {lstatSync, mkdirSync} from 'node:fs'
import {uptime} from 'node:os'
import {readFile, writeFile, rename, unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {authRoot,dir,home} from '../lib/paths.mjs'
import {createHash, randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {parseQuota, readCache} from '../quota-plugin/src/quota.ts'

export const slots=Object.freeze([1,2,3,4,5,6])
export {authRoot,dir}

const ttl=300000
// Retain only successful readings in the existing local, identity-checked
// cache. No timer, extra quota requests, account identifiers or tool payloads.
function observations(value,reset,now){
  const until=Date.parse(reset)
  if(!Array.isArray(value)||!(until>now))return []
  const valid=[]
  for(const point of value.slice(-64)){
    if(!Array.isArray(point)||point.length!==2)continue
    const [at,remaining]=point
    if(Number.isSafeInteger(at)&&at>0&&at<=now&&at>now-18000000&&at>(valid.at(-1)?.[0]??0)&&
       Number.isFinite(remaining)&&remaining>=0&&remaining<=100)valid.push([at,remaining])
  }
  return valid
}
const iso=ms=>new Date(ms).toISOString()
const slotLabel=n=>'#'+n
function directory(path,create=false){
  if(create)mkdirSync(path,{recursive:true,mode:0o700})
  const info=lstatSync(path,{throwIfNoEntry:false})
  if(info && (info.isSymbolicLink()||!info.isDirectory()))throw Error('数据目录不安全')
}
function regular(path){
  const info=lstatSync(path,{throwIfNoEntry:false})
  if(info && (info.isSymbolicLink()||!info.isFile()||info.nlink!==1))throw Error('账号文件不安全')
  return info
}
export function cacheFile(runtime=dir,name='pool.json',create=false){
  if(!['pool.json','availability.json'].includes(name))throw Error('无效缓存')
  if(runtime===dir)directory(home,create)
  directory(runtime,create)
  const file=join(runtime,name)
  regular(file)
  return file
}
export function authFile(n,root=authRoot,create=false){
  if(!slots.includes(n))throw Error('无效槽位')
  if(root===authRoot)directory(home,create)
  const parents=n===1?[root]:[root,join(root,'pool')]
  for(const path of parents)directory(path,create)
  const file=join(parents.at(-1),n===1?'auth.json':'slot-'+n+'.json')
  regular(file)
  return file
}

// Do not infer a crash from age alone. A live writer may be waiting on I/O.
function abandoned(owner,mtime){
  const age=Date.now()-mtime
  if(!(age>60000))return false
  if(owner==='')return uptime()>0&&age>uptime()*1000+60000
  if(!/^[1-9]\d{0,9}$/.test(owner)||Number(owner)>2147483647)return false
  try{process.kill(Number(owner),0)}catch(error){return error.code==='ESRCH'}
  return false
}

async function recover(file){
  const first=regular(file)
  if(!first?.ino||first.size>10||Date.now()-first.mtimeMs<=60000)return
  const owner=await readFile(file,'utf8').catch(()=>null)
  if(owner===null||!abandoned(owner,first.mtimeMs))return
  // Only one contender may retire this generation. A newer lock is unrelated.
  const guard=file+'.reap-'+first.ino+'-'+Math.trunc(first.mtimeMs)
  try{await writeFile(guard,'',{flag:'wx',mode:0o600})}catch(e){if(e.code==='EEXIST')return;throw e}
  try{
    if(await readFile(file,'utf8').catch(()=>null)!==owner)return
    const last=regular(file)
    if(last&&['ino','dev','mtimeMs','ctimeMs','size'].every(k=>last[k]===first[k])&&
       abandoned(owner,last.mtimeMs))await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e})
  }finally{await unlink(guard).catch(()=>{})}
}

async function locked(file,run,timeout=5000){
  const start=performance.now()
  for(;;){
    try{await writeFile(file,String(process.pid),{flag:'wx',mode:0o600});break}
    catch(err){
      if(err.code!=='EEXIST')throw err
      if(performance.now()-start>=timeout)throw Object.assign(Error('Account pool busy'),{code:'POOL_BUSY'})
      await recover(file)
      await delay(50)
    }
  }
  try{return await run()}finally{await unlink(file).catch(()=>{})}
}

export function tier(raw){
  const label=String(raw??'').toLowerCase()
  return ['ultra','pro','plus','free','basic'].find(t=>new RegExp('(?:^|[^a-z])'+t+'(?:$|[^a-z])').test(label))??'--'
}
function identity(n,s){
  const id=s.accountEmail?.trim().toLowerCase()
  // A bare slot number cannot identify a signed-in account across processes.
  if(!id)throw Error('无法核实账号身份')
  return '#'+n+'-'+createHash('sha256').update(id).digest('hex').slice(0,12)
}
function threshold(){
  const value=Number(process.env.ORCA_PI_SWITCH_THRESHOLD?.trim()||5)
  return value>=0&&value<=100?value:5
}
function resetPassed(w,now,updatedAt){
  if(w?.reset)return Date.parse(w.reset)<=now
  return w?.remaining===0 && !(now-Date.parse(updatedAt)<900000)
}
function unavailable(row,model,now){
  if(row.status!=='ready')return row.status
  if(model!=='gemini-auto' && ['free','basic'].includes(row.plan))return 'unsupported'
  if(Date.parse(row.cooldownUntil)>now)return 'cooldown'
  if(row.current?.remaining===0||row.weekly?.remaining===0)return 'exhausted'
  return 'ready'
}
export function choose(rows,active,excluded=new Set()){
  const eligible=rows.filter(r=>r.status==='ready'&&!excluded.has(r.slot))
  const safe=eligible.filter(r=>(r.current?.remaining??101)>threshold()&&(r.weekly?.remaining??101)>2)
  const fresh=safe.filter(r=>!r.stale)
  const preferred=fresh.length?fresh:safe
  const candidates=preferred.length?preferred:eligible
  return preferred.find(r=>r.slot===active)??candidates.sort((a,b)=>
    (b.current?.remaining??-1)-(a.current?.remaining??-1))[0]
}
export function exhausted(rows){
  const times=rows.filter(r=>['exhausted','cooldown'].includes(r.status)).map(r=>
    Math.max(Date.parse(r.cooldownUntil)||0,...[r.current,r.weekly].map(w=>w?.remaining===0?Date.parse(w.reset)||0:0))).filter(Boolean)
  const labels={'signed-out':'未登录',terms:'条款未确认',unavailable:'状态未知',exhausted:'额度耗尽',unsupported:'模型不可用'}
  const detail=rows.map(r=>{
    const reason=r.status==='cooldown'?({model:'模型暂不可用',quota:'额度冷却',rate:'请求受限'}[r.cooldownReason]??'冷却中'):labels[r.status]??'本轮已尝试'
    return '#'+r.slot+' '+reason
  })
  return 'Gemini Web 无可用账号。'+detail.join('，')+'。最早预计恢复时间'+(times.length?' '+iso(Math.min(...times)):'未知，请检查登录、条款或模型权限。')
}

export function createPool({createMcpAuthManager,root=authRoot,runtime=dir,now=Date.now,query,renameCache=rename}){
  const file=join(runtime,'pool.json')
  const managers=new Map()
  const consumed=new Set()
  function manager(n){
    const authPath=authFile(n,root)
    if(!managers.has(n))managers.set(n,createMcpAuthManager({authPath}))
    return managers.get(n)
  }
  function inspect(n){
    const empty={slot:n,account:slotLabel(n),plan:'--'}
    try{
      const s=manager(n).status()
      if(!s.signedIn)return {...empty,status:'signed-out'}
      if(s.readOnlyExternal)return {...empty,status:'unavailable'}
      return {...empty,account:identity(n,s),plan:tier(s.subscriptionTier),
        status:s.termsAccepted===true?'ready':'terms'}
    }catch{return {...empty,status:'unavailable'}}
  }
  async function state(){
    try{
      const raw=JSON.parse(await readFile(cacheFile(runtime),'utf8')),saved=readCache(raw)
      for(const row of saved?.pool??[]){
        const reason=raw.pool?.[row.slot-1]?.cooldownReason
        if(row.cooldownUntil&&['model','quota','rate'].includes(reason))row.cooldownReason=reason
        const series=observations(raw.pool?.[row.slot-1]?.observations,row.current?.reset,now())
        if(series.length)row.observations=series
      }
      return saved
    }
    catch(err){if(err.code==='ENOENT')return null;throw err}
  }
  function rows(saved,model){
    const time=now()
    return slots.map(n=>{
      const live=inspect(n)
      const old=saved?.pool?.find(r=>r.slot===n&&r.account===live.account)
      const row={...live,current:null,weekly:null,updatedAt:null,cooldownUntil:null}
      if(live.status==='ready'&&old){
        row.plan=live.plan==='--'?tier(old.plan):live.plan
        row.current=resetPassed(old.current,time,old.updatedAt)?null:old.current
        if(row.current&&old.observations)row.observations=old.observations
        row.weekly=resetPassed(old.weekly,time,old.updatedAt)?null:old.weekly
        row.updatedAt=old.updatedAt
        if(Date.parse(old.cooldownUntil)>time){
          row.cooldownUntil=old.cooldownUntil
          if(old.cooldownReason)row.cooldownReason=old.cooldownReason
        }
        if(old.stale)row.stale=true
      }
      row.status=unavailable(row,model,time)
      return row
    })
  }
  async function update(change,model='gemini-neon'){
    cacheFile(runtime,'pool.json',true)
    return locked(file+'.lock',async()=>{
      const saved=await state()
      const pool=rows(saved,model)
      const prev=saved?.activeSlot??1
      const activeSlot=change(pool,prev)??prev
      const active=pool[activeSlot-1]
      const {account,plan,current,weekly}=active
      const next={account,plan,current,weekly,activeSlot,pool,updatedAt:iso(now())}
      const tmp=file+'.'+randomUUID()+'.tmp'
      try{
        await writeFile(tmp,JSON.stringify(next),{mode:0o600,flag:'wx'})
        // A concurrent Windows reader can briefly deny replacement. Keep
        // the writer lock and the same temp file. Never unlink the live
        // cache, change its permissions, or repeat the quota request.
        for(let attempt=0;;attempt++){
          try{await renameCache(tmp,file);break}
          catch(err){
            if(process.platform!=='win32'||!['EPERM','EBUSY'].includes(err.code)||attempt>=4)throw err
            await delay(25*2**attempt)
          }
        }
      }finally{await unlink(tmp).catch(()=>{})}
      return next
    })
  }
  async function refresh({force=false,only,spent=false}={}){
    if(only!=null&&!slots.includes(only))throw Error('无效槽位')
    cacheFile(runtime,'pool.json',true)
    const started=now()
    for(const n of slots){
      if((only&&only!==n)||(spent&&!consumed.has(n)))continue
      const read=async()=>rows(await state(),'gemini-auto')[n-1]
      function needed(r){
        if(!['ready','cooldown','exhausted'].includes(r.status))return false
        if(force)return true
        if(r.cooldownUntil||r.status==='exhausted')return false
        const age=now()-Date.parse(r.updatedAt)
        if(r.stale&&age>=0&&age<30000&&!spent)return false
        if(r.stale)return true
        return spent||!r.current||!r.weekly||!(age>=0&&age<ttl)
      }
      if(!needed(await read()))continue
      await locked(file+'.'+n+'.lock',async()=>{
        const before=await read()
        if(!needed(before)||Date.parse(before.updatedAt)>started)return
        const owner=manager(n)
        const initial=owner.status()
        if(!initial.signedIn||initial.readOnlyExternal||initial.termsAccepted!==true||identity(n,initial)!==before.account)return
        let result
        try{
          result=parseQuota(await query(authFile(n,root)),new Date(now()))
          if(!result?.current||!result.weekly)result=null
        }catch{result=null}
        await update(pool=>{
          const row=pool[n-1]
          if(row.account!==before.account||!['ready','cooldown','exhausted','unsupported'].includes(row.status)||
             managers.get(n)!==owner||owner.status().accountEpoch!==initial.accountEpoch)return
          row.updatedAt=iso(now())
          if(!result){row.stale=true;return}
          delete row.stale
          const at=Date.parse(row.updatedAt)
          const latest=result.current
          const previous=Date.parse(row.current?.reset)===Date.parse(latest.reset)?row.observations??[]:[]
          delete row.observations
          if(Date.parse(latest.reset)>at){
            const series=previous.filter(([time])=>time<at)
            series.push([at,latest.remaining])
            row.observations=series.slice(-64)
          }
          row.current=result.current
          row.weekly=result.weekly
          if([row.current,row.weekly].some(w=>w.remaining===0&&!w.reset)&&!row.cooldownUntil)
            row.cooldownUntil=iso(now()+900000)
          if(tier(result.plan)!=='--')row.plan=tier(result.plan)
          row.status=unavailable({...row,status:'ready'},'gemini-neon',now())
        })
        consumed.delete(n)
      },25000)
    }
    return update((pool,prev)=>choose(pool,prev)?.slot)
  }
  return {
    refresh, state,
    async status(model='gemini-neon'){const saved=await state();return {activeSlot:saved?.activeSlot??1,pool:rows(saved,model)}},
    async use(slot){
      return update(pool=>{
        if(slot==='auto')return choose(pool,null)?.slot
        const row=slots.includes(slot)?pool[slot-1]:null
        if(!['ready','cooldown','exhausted'].includes(row?.status))throw Error('槽位不可用')
        if(row.status==='cooldown'){
          row.cooldownUntil=null
          delete row.cooldownReason
          row.status=unavailable({...row,status:'ready'},'gemini-neon',now())
        }
        return slot
      })
    },
    async reset(n){
      if(!slots.includes(n))throw Error('无效槽位')
      consumed.delete(n)
      managers.get(n)?.dispose()
      managers.delete(n)
      await update((pool,prev)=>{pool[n-1]=rows(null,'gemini-neon')[n-1];return choose(pool,prev)?.slot})
    },
    async pick(model,excluded){
      let selected
      const snapshot=await update((pool,prev)=>{
        selected=choose(pool,prev,excluded)
        return selected?.slot
      },model)
      if(!selected)throw Object.assign(Error(exhausted(snapshot.pool)),{code:'NO_AVAILABLE_ACCOUNT'})
      return selected
    },
    async credential(row,signal){
      const n=row.slot,m=manager(n),s=m.status()
      const current=()=>{
        try{
          const live=manager(n).status()
          return managers.get(n)===m&&live.signedIn&&!live.readOnlyExternal&&live.termsAccepted===true&&
            live.accountEpoch===s.accountEpoch&&identity(n,live)===row.account
        }catch{return false}
      }
      if(!current())throw Error('槽位身份已变化')
      const acquire=()=>m.getValidCredential({signal,expectedAccountEpoch:s.accountEpoch})
      signal?.throwIfAborted()
      let credential
      try{credential=await acquire()}
      catch(error){
        if(!retryBeforeSend(error)||!current())throw error
        await delay(2000,undefined,{signal})
        if(!current())throw Error('槽位身份已变化')
        credential=await acquire()
      }
      if(!current())throw Error('槽位身份已变化')
      return {accessToken:credential.access,accountId:row.account+'-'+s.accountEpoch,isCurrent:current}
    },
    spent(n){consumed.add(n)},
    async cool(selected,model,reason='quota'){
      await update(pool=>{
        const r=pool[selected.slot-1]
        if(r.account!==selected.account)return
        if(reason!=='quota'&&r.cooldownReason==='quota')return
        const reset=Date.parse(r.current?.reset)
        r.cooldownReason=reason
        r.cooldownUntil=iso(reason==='quota'&&reset>now()?reset:now()+900000)
        r.status='cooldown'
      },model)
    },
    dispose(){for(const m of managers.values())m.dispose();managers.clear()}
  }
}

// An authentication failure may wrap a network error. Only retry an
// unambiguous connection problem, never a response, an abort or a cycle.
export function retryBeforeSend(error){
  let transient=false
  for(let depth=0;error!=null;depth++,error=error.cause){
    if(depth>=8||typeof error!=='object'||error.name==='AbortError'||
       error.status!=null||error.statusCode!=null||error.response!=null||error.error!=null)return false
    if(error.code!=null){
      if(!['ECONNREFUSED','EAI_AGAIN','ETIMEDOUT','ENETUNREACH','EHOSTUNREACH'].includes(error.code))return false
      transient=true
    }
  }
  return transient
}
