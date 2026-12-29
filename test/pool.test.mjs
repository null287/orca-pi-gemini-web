import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join,basename,dirname} from 'node:path'
import {link,mkdir,mkdtemp,readFile,readdir,rename,rm,symlink,utimes,writeFile} from 'node:fs/promises'
import {uptime} from 'node:os'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {accounts,loginFlow} from '../bridge/accounts.mjs'
import {createPool,authFile,retryBeforeSend} from '../bridge/pool.mjs'
import {inspectQuota} from '../bridge/quota.mjs'
import {cli} from '../lib/paths.mjs'
import {loadConnector} from '../bridge/index.mjs'
import {registerProvider as configure,providerId as provider} from '../bridge/provider-stream.mjs'
import {pathToFileURL} from 'node:url'
import {historyEntry,isSlot,parseQuota,readCache,readHistory,status} from '../quota-plugin/src/quota.ts'

const dir=join(import.meta.dirname,'../_scratch')
await mkdir(dir,{recursive:true})
const api=await import(pathToFileURL(join(dirname(cli),'auth.js')).href)
async function fixture(t,values){
  const runtime=await mkdtemp(join(dir,'pool-test-'))
  const root=join(runtime,'auth')
  const slots=values.map(v=>typeof v==='number'?{remaining:v}:v)
  const number=path=>Number(/slot-(\d)/.exec(basename(path))?.[1]??1)
  const requests=[]
  let time=Date.now()
  const start=time
  const options={root,runtime,now:()=>time,createMcpAuthManager({authPath}){
    const n=number(authPath)
    assert.equal(authPath,authFile(n,root))
    return {
      status:()=>({signedIn:!!slots[n-1],termsAccepted:slots[n-1]?.terms!==false,readOnlyExternal:slots[n-1]?.external,
        accountEpoch:slots[n-1]?.epoch??1,subscriptionTier:slots[n-1]?.plan??'pro',accountEmail:slots[n-1]?.email??'private'+n+'@example.invalid'}),
      getValidCredential:async()=>({access:'offline'}),dispose(){}
    }
  },async query(path){
    const n=number(path)
    requests.push(n)
    const {remaining,weekly=85,reset=n,fail}=slots[n-1]
    if(fail)throw Error('private')
    const row=(label,r,h)=>label+': '+r+'% remaining ('+(100-r)+'% used)'+
      (reset===null?'':' (resets: '+new Date(start+h*3600000).toISOString()+')')
    return ['Account: private@example.invalid',row('Current usage',remaining,reset),row('Weekly limit',weekly,160)].join('\n')
  }}
  const pool=createPool(options)
  t.after(async()=>{pool.dispose();await rm(runtime,{force:true,recursive:true})})
  return {runtime,root,pool,requests,slots,start,options,advance:ms=>time+=ms}
}
test('pinned connector quota formatting matches the panel parser',async()=>{
  const {formatQuotaDisplay}=await loadConnector()
  const now=new Date(),reset=new Date(+now+1234567).toISOString()
  const usage={usageRows:[
    {label:'Weekly limit',providerPercent:33,providerTimestamp:reset},
    {label:'Current usage',providerPercent:15,providerTimestamp:reset}
  ]}
  for(const [tier,label] of Object.entries({pro:'AI Pro',plus:'AI Plus',ultra:'AI Ultra',
    ultra_neon:'Ultra/Neon',free:'Free',basic:'basic'})){
    const parsed=parseQuota(formatQuotaDisplay(usage,{tier}),now)
    assert.equal(parsed.plan,label)
    assert.deepEqual(parsed.current,{remaining:85,used:15,reset})
    assert.deepEqual(parsed.weekly,{remaining:67,used:33,reset})
  }
})
test('an external credential is never used, even when marked signed-in',async t=>{
  const f=await fixture(t,[{remaining:98,external:true}])
  assert.equal((await f.pool.refresh({force:true})).pool[0].status,'unavailable')
  await assert.rejects(f.pool.pick('gemini-neon'),{code:'NO_AVAILABLE_ACCOUNT'})
  assert.deepEqual(f.requests,[])
})
test('a quota response cannot cross identities or an intervening sign-out and re-login',async t=>{
  for(const change of [{email:'second@example.invalid'},{epoch:2}]){
    const f=await fixture(t,[72])
    const pool=createPool({...f.options,async query(path){
      const text=await f.options.query(path)
      Object.assign(f.slots[0],change)
      return text
    }})
    t.after(()=>pool.dispose())
    const saved=await pool.refresh()
    assert.equal(saved.current,null)
    assert.equal(saved.pool[0].updatedAt,null)
    assert.deepEqual(f.requests,[1])
  }
})
test('identity loss invalidates credentials, cooldown and cached quota',async t=>{
  const f=await fixture(t,[82])
  const first=await f.pool.refresh()
  const row=first.pool[0]
  const credential=await f.pool.credential(row)
  assert.ok(credential.isCurrent())
  f.slots[0].email='other@example.invalid'
  assert.equal(credential.isCurrent(),false)
  await assert.rejects(f.pool.credential(row),/槽位身份/)
  await f.pool.cool(row,'gemini-neon')
  const replacement=(await f.pool.status()).pool[0]
  assert.equal(replacement.current,null)
  assert.equal(replacement.cooldownUntil,null)
  f.slots[0].email=''
  assert.equal((await f.pool.status()).pool[0].status,'unavailable')
  await assert.rejects(f.pool.refresh({only:0}),/无效槽位/)
  assert.deepEqual(f.requests,[1])
  first.pool[0].account='#2-123456789abc'
  assert.equal(readCache(first),null)
})
test('a hard-linked cache cannot be read or replaced',async t=>{
  const f=await fixture(t,[82])
  await f.pool.refresh()
  const file=join(f.runtime,'pool.json')
  await link(file,join(f.runtime,'duplicate'))
  await assert.rejects(f.pool.status(),/文件不安全/)
  await assert.rejects(f.pool.refresh({force:true}),/文件不安全/)
  assert.deepEqual(f.requests,[1])
})
test('installed auth manager honors all six explicit empty fixture paths without querying',async t=>{
  const f=await fixture(t,[])
  const paths=[]
  const pool=createPool({...f.options,createMcpAuthManager:options=>{
    const manager=api.createMcpAuthManager(options)
    paths.push(manager.authPath)
    return manager
  }})
  t.after(()=>pool.dispose())
  const data=await pool.refresh()
  assert.deepEqual(paths,[1,2,3,4,5,6].map(n=>authFile(n,f.root)))
  assert.deepEqual(data.pool.map(row=>row.slot),[1,2,3,4,5,6])
  assert.ok(data.pool.every(row=>row.status==='signed-out'))
  assert.deepEqual(f.requests,[])
})
test('four-slot file migrates without losing quota, cooldown, identity or the active slot',async t=>{
  const {pool,runtime}=await fixture(t,[47,80])
  const before=await pool.refresh()
  await pool.cool(before.pool[0],'gemini-neon')
  await pool.use(2)
  const old=await pool.state()
  old.pool.length=4
  await writeFile(join(runtime,'pool.json'),JSON.stringify(old))
  const migrated=await pool.state()
  assert.deepEqual(migrated.pool.slice(0,4),old.pool)
  assert.equal(migrated.activeSlot,2)
  assert.equal(migrated.current.remaining,80)
  assert.equal(migrated.pool[0].status,'cooldown')
  assert.ok(migrated.pool[0].cooldownUntil)
  assert.deepEqual(migrated.pool.slice(4),[5,6].map(slot=>({
    slot,account:'#'+slot,plan:'--',status:'signed-out',current:null,weekly:null,updatedAt:null,cooldownUntil:null
  })))
  assert.deepEqual((await pool.refresh()).pool,migrated.pool)
  assert.equal(JSON.parse(await readFile(join(runtime,'pool.json'),'utf8')).pool.length,6)
  assert.equal(readCache({...old,activeSlot:5}),null)
  for(const rows of [old.pool.toReversed(),migrated.pool.slice(0,5),[...migrated.pool,old.pool[0]],
    migrated.pool.with(5,migrated.pool[4])])assert.equal(readCache({...old,pool:rows}),null)
})
test('six-slot cache, status and history admit 5 and 6 but reject malformed identifiers',async t=>{
  const {pool}=await fixture(t,[10,20,30,40,50,60])
  await pool.refresh()
  const full=readCache(await pool.use(6))
  assert.match(full.account,/^#6-[a-f0-9]{12}$/)
  assert.match(full.pool[4].account,/^#5-[a-f0-9]{12}$/)
  assert.match(status(full,'remaining',false,new Date()).text,/6\/6$/)
  const item=historyEntry(full,new Date())
  assert.equal(item.readyCount,6)
  const counts=[0,1,2,3,4,5,6]
  assert.deepEqual(readHistory([...counts,-1,7,'6',1.5].map(readyCount=>({...item,readyCount}))).map(x=>x.readyCount),counts)
  for(const n of [0,1.1,7,'5',null])assert.equal(isSlot(n),false)
  for(const n of [5,6])assert.equal(isSlot(n),true)
})
test('one account, cache TTL, consumed slot, stale and masked metadata',async t=>{
  const f=await fixture(t,[81])
  await f.pool.refresh()
  await f.pool.refresh()
  const {web}=await inspectQuota(f.runtime)
  assert.equal(web.activeSlot,1)
  assert.equal(web.current.remaining,81)
  assert.equal(web.weekly.remaining,85)
  assert.deepEqual(web.pool.map(r=>r.status),['ready',...Array(5).fill('signed-out')])
  assert.deepEqual(f.requests,[1])
  f.pool.spent(1)
  await f.pool.refresh({spent:true})
  f.advance(300001)
  f.slots[0].fail=true
  const stale=await f.pool.refresh()
  assert.equal(stale.pool[0].stale,true)
  assert.equal(stale.current.remaining,81)
  assert.deepEqual(f.requests,[1,1,1])
  assert.doesNotMatch(await readFile(join(f.runtime,'pool.json'),'utf8'),/private|example|offline/)
})
test('prefer a fresh reading to a stale active slot and recheck after 30 seconds',async t=>{
  const f=await fixture(t,[88,66])
  await f.pool.refresh()
  f.slots[0].fail=true
  f.advance(300001)
  const state=await f.pool.refresh()
  assert.equal(state.pool[0].stale,true)
  assert.equal(state.activeSlot,2)
  f.advance(29999)
  await f.pool.refresh()
  assert.deepEqual(f.requests,[1,2,1,2])
  f.slots[0].fail=false
  f.advance(1)
  assert.ok(!(await f.pool.refresh()).pool[0].stale)
  assert.deepEqual(f.requests,[1,2,1,2,1])
})
test('passive quota samples use successful refreshes only, never mix windows or account identities',async t=>{
 const f=await fixture(t,[100])
 await f.pool.refresh()
 f.advance(120000)
 f.slots[0].remaining=84
 await f.pool.refresh({force:true})
 await f.pool.pick('gemini-neon')
 assert.deepEqual(f.requests,[1,1])
 assert.deepEqual((await f.pool.state()).pool[0].observations,[[f.start,100],[f.start+120000,84]])
 f.slots[0].fail=true
 await f.pool.refresh({force:true})
 assert.equal((await f.pool.state()).pool[0].observations.length,2)
 f.slots[0].fail=false
 f.slots[0].reset=2
 f.advance(2000)
 await f.pool.refresh({force:true})
 assert.equal((await f.pool.state()).pool[0].observations.length,1)
 f.slots[0].email='changed@example.invalid'
 await f.pool.refresh({force:true})
 assert.equal((await f.pool.state()).pool[0].observations.length,1)
 assert.doesNotMatch(await readFile(join(f.runtime,'pool.json'),'utf8'),/example\.invalid/)
})
test('thresholds, sticky routing, manual choice, missing login, terms and model support',async t=>{
  const f=await fixture(t,[5,60,91,{remaining:99,weekly:2}])
  const {pool,slots}=f
  assert.equal((await pool.refresh()).activeSlot,3)
  await pool.use(2)
  assert.equal((await pool.pick('gemini-neon')).slot,2)
  assert.equal((await pool.use('auto')).activeSlot,3)
  slots[2].terms=false
  slots[1].plan='free'
  slots[0]=null
  assert.equal((await pool.pick('gemini-neon')).slot,4)
  assert.equal((await pool.pick('gemini-auto')).slot,2)
})
test('status defaults to Neon but matches the Auto pick for Free and Basic without a quota query',async t=>{
  for(const plan of ['free','basic']){
    const {pool,requests}=await fixture(t,[{plan,remaining:80}])
    const slot=await pool.pick('gemini-auto')
    const active=await pool.status('gemini-auto')
    assert.equal(active.activeSlot,slot.slot)
    assert.equal(active.pool[0].account,slot.account)
    assert.equal(active.pool[0].status,'ready')
    assert.equal((await pool.status()).pool[0].status,'unsupported')
    assert.equal((await pool.status('gemini-helium')).pool[0].status,'unsupported')
    assert.deepEqual(requests,[])
  }
})
test('adjustable threshold, weekly boundary and single low balance',async t=>{
  const old=process.env.ORCA_PI_SWITCH_THRESHOLD
  t.after(()=>{if(old===undefined)delete process.env.ORCA_PI_SWITCH_THRESHOLD;else process.env.ORCA_PI_SWITCH_THRESHOLD=old})
  process.env.ORCA_PI_SWITCH_THRESHOLD='18'
  const f=await fixture(t,[18,80,{remaining:98,weekly:2}])
  assert.equal((await f.pool.refresh()).activeSlot,2)
  f.slots[1]=f.slots[2]=null
  assert.equal((await f.pool.pick('gemini-neon')).slot,1)
})
test('Windows cache replacement retries only the same locked rename and preserves the last good file', {skip:process.platform!=='win32'},async t=>{
  const f=await fixture(t,[50,80])
  await f.pool.refresh()
  const dest=join(f.runtime,'pool.json')
  for(const code of ['transient','EPERM','EIO']){
    const before=await readFile(dest,'utf8'),sources=new Set()
    let calls=0
    const p=createPool({...f.options,async renameCache(from,to){
      sources.add(from)
      assert.equal(to,dest)
      assert.equal(await readFile(dest+'.lock','utf8'),String(process.pid))
      assert.equal(await readFile(dest,'utf8'),before)
      calls++
      if(code==='transient'&&calls===3)return rename(from,to)
      throw Object.assign(Error('simulated lock'),{code:code==='transient'?(calls===1?'EPERM':'EBUSY'):code})
    }})
    try{
      if(code==='transient'){
        await p.use(2)
        assert.equal(JSON.parse(await readFile(dest,'utf8')).activeSlot,2)
        assert.equal(calls,3)
      }else{
        await assert.rejects(p.use(1),{code})
        assert.equal(calls,code==='EPERM'?5:1)
        assert.equal(await readFile(dest,'utf8'),before)
      }
      assert.equal(sources.size,1)
      assert.deepEqual((await readdir(f.runtime)).filter(n=>/\.(tmp|lock)$/.test(n)),[])
      assert.deepEqual(f.requests,[1,2])
    }finally{p.dispose()}
  }
})
test('cooldown persists, force is explicit, coalesced cross-instance collection, reset restores slot',async t=>{
  const f=await fixture(t,[50,80])
  const second=createPool(f.options)
  await Promise.all([f.pool.refresh(),second.refresh()])
  assert.deepEqual(f.requests,[1,2])
  await f.pool.cool(await f.pool.pick('gemini-neon'),'gemini-neon')
  f.advance(310000)
  assert.equal((await second.refresh()).activeSlot,2)
  assert.deepEqual(f.requests,[1,2,2])
  await f.pool.refresh({force:true})
  assert.deepEqual(f.requests,[1,2,2,1,2])
  assert.equal((await second.status()).pool[0].status,'cooldown')
  f.advance(3600000)
  assert.equal((await second.refresh()).pool[0].status,'ready')
  second.dispose()
})
test('manual use clears only local cooldown, preserves real exhaustion and automatic eligibility',async t=>{
  const {pool,slots}=await fixture(t,[90,null,{terms:false},{plan:'free'},70,0])
  const data=await pool.refresh()
  await pool.cool(data.pool[4],'gemini-neon')
  assert.equal((await pool.status()).pool[4].status,'cooldown')
  assert.equal((await pool.use(5)).activeSlot,5)
  assert.equal((await pool.state()).pool[4].cooldownUntil,null)
  assert.equal((await pool.pick('gemini-neon')).slot,5)
  assert.equal((await pool.use(6)).activeSlot,6)
  assert.equal((await pool.status()).pool[5].status,'exhausted')
  await pool.cool(data.pool[5],'gemini-neon')
  const exhausted=(await pool.use(6)).pool[5]
  assert.equal(exhausted.status,'exhausted')
  assert.equal(exhausted.cooldownUntil,null)
  assert.equal((await pool.use('auto')).activeSlot,1)
  slots[0].email=123 // unreadable account identity
  for(const n of [1,2,3,4,7,'5',null])await assert.rejects(pool.use(n),/槽位不可用/)
})
test('management protects login 1, validates paths and isolates each command',async t=>{
  const f=await fixture(t,[50,80,60,90,70,20])
  const calls=[]
  const run=(...args)=>accounts(args,{...f,execute:async(cmd,env)=>calls.push([cmd,env.GEMINI_MCP_AUTH_PATH])})
  for(const args of [['login','1','--accept-terms'],['login','7'],['logout','1'],['logout','1','bad'],['use','0']])
    await assert.rejects(run(...args))
  assert.equal(calls.length,0)
  for(const n of [2,3,4,5,6]){
    await run('login',String(n),'--accept-terms')
    await run('logout',String(n))
    assert.equal(calls.at(-2)[1],join(f.root,'pool','slot-'+n+'.json'))
    assert.equal(calls.at(-1)[1],calls.at(-2)[1])
  }
  await run('logout','1','--force')
  assert.deepEqual(calls.at(-1),['logout',join(f.root,'auth.json')])
  f.slots[0]=null
  await run('login','1','--accept-terms')
  assert.deepEqual(calls.at(-1),['login',join(f.root,'auth.json')])
  assert.equal((await run('quota','3')).current.remaining,60)
  assert.deepEqual(f.requests,[3])
  assert.equal((await run('use','2')).activeSlot,2)
  assert.equal((await run('status')).activeSlot,2)
  const linked=join(f.runtime,'linked')
  await mkdir(linked)
  await symlink(f.root,join(linked,'pool'),process.platform==='win32'?'junction':'dir')
  assert.throws(()=>authFile(2,linked))
  assert.throws(()=>authFile(6,linked,true))
  const path=authFile(6,f.root)
  await writeFile(path,'{}')
  await link(path,join(f.root,'pool','slot-5.json'))
  for(const n of [5,6])assert.throws(()=>authFile(n,f.root,true),/账号文件不安全/)
})

function loginFixture(t,{signedIn=false,refreshFails=false}={}){
  const input=new PassThrough(),output=new PassThrough(),signals=new EventEmitter()
  const events=[],calls=[]
  const flow={flowId:'flow-6',state:'pending',authorizationUrl:'https://accounts.google.com/o/oauth2/auth?state=abc',
    expiresAt:new Date(Date.now()+300000).toISOString(),accountEmail:'private@example.invalid',accessToken:'secret'}
  const authManager={
    status:()=>({signedIn}),
    async beginLogin(options){calls.push(['begin',options]);return flow},
    getLoginFlow:id=>id===flow.flowId?flow:null,
    async completeLoginCallback(id,url){
      calls.push(['callback',id,url])
      if(url!=='http://localhost:1234/?code=secret&state=abc')
        throw Object.assign(Error('private@example.invalid fixture/auth.json'),{code:'INVALID_LOGIN_STATE'})
      flow.state='completed'
      return flow
    },
    cancelLogin:id=>calls.push(['cancel',id]),
    dispose:()=>calls.push(['dispose-auth'])
  }
  const rows=[1,2,3,4,5,6].map(slot=>({
    slot,account:'#'+slot+'-00000000000'+slot,status:'ready',plan:'pro'
  }))
  const pool={
    async reset(n){calls.push(['reset',n])},
    async refresh(o){calls.push(['refresh',o]);if(refreshFails)throw Error('secret')},
    async status(){calls.push(['status']);return {pool:rows}},
    dispose:()=>calls.push(['dispose-pool'])
  }
  const options={authManager,pool,input,output,signals,pollMs:5,acceptTerms:true}
  const send=msg=>input.write(JSON.stringify(msg)+'\n')
  output.on('data',chunk=>{
    const line=chunk.toString()
    assert.match(line,/^[^\r\n]+\n$/)
    assert.doesNotMatch(line,/private|secret|accessToken|refreshToken|auth\.json|@/)
    events.push(JSON.parse(line))
  })
  t.after(()=>{
    input.destroy()
    output.destroy()
    assert.equal(signals.listenerCount('SIGINT')+signals.listenerCount('SIGTERM'),0)
    assert.deepEqual(calls.slice(-2),[['dispose-auth'],['dispose-pool']])
  })
  return {options,flow,events,calls,rows,send}
}

test('no implicit consent via command options, wrong flags or repeated flags',async t=>{
  for(const flags of [[],['--force'],['--accept-terms','--accept-terms']]){
    const {options,events,calls}=loginFixture(t)
    await assert.rejects(accounts(['login','1',...flags],options),{code:'TERMS_REQUIRED'})
    assert.equal(await accounts(['login-flow','1',...flags],options),1)
    assert.deepEqual(events.map(e=>[e.event,e.code]),[['failed','TERMS_REQUIRED']])
    assert.ok(!calls.some(([action])=>action==='begin'))
  }
})
test('login-flow rejects a bad state, accepts a corrected callback and finds a duplicate despite failed quota',async t=>{
  const {options,events,calls,rows,flow,send}=loginFixture(t,{refreshFails:true})
  rows[5].account='#6-000000000002'
  rows[0].status='signed-out'
  rows[0].account='#1-000000000002'
  const result=accounts(['login-flow','6','--accept-terms'],options)
  await t.waitFor(()=>assert.equal(events.length,1))
  assert.deepEqual(events[0],{event:'ready',slot:6,flowId:flow.flowId,
    authorizationUrl:flow.authorizationUrl,expiresAt:flow.expiresAt})
  send({command:'callback',url:'http://localhost:1234/?state=wrong'})
  await t.waitFor(()=>assert.equal(events.length,2))
  assert.equal(events[1].event,'callback-error')
  assert.equal(events[1].code,'INVALID_LOGIN_STATE')
  send({command:'callback',url:'http://localhost:1234/?code=secret&state=abc'})
  assert.equal(await result,0)
  assert.deepEqual(events.slice(2),[
    {event:'finalizing',slot:6,flowId:flow.flowId},
    {event:'completed',slot:6,flowId:flow.flowId,plan:'pro',duplicateSlot:2}
  ])
  assert.deepEqual(calls[0],['begin',{acceptTerms:true}])
  assert.deepEqual(calls.slice(3,6),[['reset',6],['refresh',{force:true,only:6}],['status']])
})
test('login-flow polls browser completion once and permits first sign-in to slot 1',async t=>{
  const {options,events,flow,rows}=loginFixture(t)
  rows[0].account='#1'
  const result=loginFlow(1,options)
  await t.waitFor(()=>assert.equal(events.length,1))
  flow.state='finalizing'
  await t.waitFor(()=>assert.equal(events.length,2))
  flow.state='completed'
  assert.equal(await result,0)
  assert.deepEqual(events.map(event=>event.event),['ready','finalizing','completed'])
  assert.equal(events.at(-1).duplicateSlot,null)
})
test('OAuth completion without a local terms receipt cannot mark a slot usable',async t=>{
  const {options,events,flow,rows}=loginFixture(t)
  rows[0].status='terms'
  const result=loginFlow(1,options)
  await t.waitFor(()=>assert.equal(events.length,1))
  flow.state='completed'
  assert.equal(await result,1)
  assert.equal(events.at(-1).code,'TERMS_NOT_RECORDED')
  const f=await fixture(t,[{terms:false,remaining:90}])
  await f.pool.refresh({force:true})
  assert.deepEqual(f.requests,[])
  await assert.rejects(f.pool.pick('gemini-auto'),{code:'NO_AVAILABLE_ACCOUNT'})
})
test('login-flow protects signed-in slot 1 without opening a listener',async t=>{
  const {options,events,calls}=loginFixture(t,{signedIn:true})
  assert.equal(await loginFlow(1,options),1)
  assert.deepEqual(events,[{event:'failed',slot:1,flowId:'',code:'SLOT_PROTECTED',message:'主槽位 #1 受保护，无法直接覆盖。'}])
  assert.ok(!calls.some(([action])=>action==='begin'))
})
for(const stop of ['cancel','EOF','close','SIGINT','SIGTERM','expired','failed']){
  test('login-flow cleans up on '+stop,async t=>{
    const {options,events,calls,flow,send}=loginFixture(t)
    const result=loginFlow(5,options)
    await t.waitFor(()=>assert.equal(events.length,1))
    const failed=['expired','failed'].includes(stop)
    if(failed)Object.assign(flow,{state:stop,errorCode:'secret',errorMessage:'private@example.invalid'})
    else if(stop==='cancel')send({command:'cancel'})
    else if(stop==='EOF')options.input.end()
    else if(stop==='close')options.input.destroy()
    else options.signals.emit(stop)
    assert.equal(await result,failed?1:0)
    assert.deepEqual(events.map(e=>e.event),['ready',failed?stop:'cancelled'])
    assert.ok(events[1].code&&events[1].message)
    assert.deepEqual(calls[1],['cancel',flow.flowId])
  })
}
test('login-flow cancels a pending callback without waiting for a token exchange',async t=>{
  const {options,events,send}=loginFixture(t)
  const callback=Promise.withResolvers()
  options.authManager.completeLoginCallback=()=>callback.promise
  const result=loginFlow(2,options)
  await t.waitFor(()=>assert.equal(events.length,1))
  send({command:'callback',url:'http://localhost:1234/'})
  send({command:'cancel'})
  assert.equal(await result,0)
  callback.resolve({state:'completed'})
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(events.map(e=>e.event),['ready','cancelled'])
})
test('login-flow rejects unexpected credential fields in the authorization URL',async t=>{
  const {options,flow,events}=loginFixture(t)
  flow.authorizationUrl+='&access_token=secret'
  assert.equal(await loginFlow(4,options),1)
  assert.deepEqual(events.map(e=>e.event),['failed'])
})
test('installed OAuth manager closes a simulated listener after a rejected callback and cancellation',async t=>{
  const {root,pool}=await fixture(t,[])
  const input=new PassThrough(),output=new PassThrough()
  const done=Promise.withResolvers()
  let closed=false
  const authManager=api.createMcpAuthManager({
    authPath:authFile(6,root,true),
    startLoopbackLogin:async()=>({
      authorizationUrl:'https://accounts.google.com/o/oauth2/auth?state=fixture',done:done.promise,
      async completeCallbackUrl(){throw Object.assign(Error('wrong state'),{code:'INVALID_LOGIN_STATE'})},
      close(){closed=true;done.reject(Error('cancelled'))}
    })
  })
  const events=[]
  output.on('data',chunk=>events.push(JSON.parse(chunk.toString())))
  const result=loginFlow(6,{authManager,pool,input,output,acceptTerms:true})
  t.after(async()=>{input.destroy();await result})
  await t.waitFor(()=>assert.equal(events.length,1))
  assert.equal(events[0].event,'ready')
  input.write('{"command":"callback","url":"http://localhost/?state=bad"}\n')
  await t.waitFor(()=>assert.equal(events.length,2))
  assert.equal(events[1].code,'INVALID_LOGIN_STATE')
  assert.equal(closed,false)
  input.end()
  assert.equal(await result,0)
  assert.equal(closed,true)
  assert.equal(events.at(-1).event,'cancelled')
})

async function streamFixture(t,values,run){
  const api=await loadConnector()
  const f=await fixture(t,values)
  await f.pool.refresh()
  let config,shutdown
  const wire=[],ids=[]
  class Fake{
    async runTurn(account,body,emit,options){
      wire.push({delta:!!options.continuation,messages:body.messages.length})
      await run(wire.length,emit)
      await emit({content:'OK'})
      return {content:'OK',continuationHandle:{bytes:Buffer.from('fake'),conversationId:options.continuation?.expectedConvId??'conv'+wire.length}}
    }
  }
  configure({on(k,fn){if(k==='session_shutdown')shutdown=fn},registerProvider(_,c){config=c}},{
    ...api,NativeDirectProvider:Fake,openDirectTurn(){throw Error('offline')},log(){},
    createGeminiStreamHandler:opts=>api.createGeminiStreamHandler({...opts,NativeDirectProvider:Fake,resolveAccessToken:async args=>{
      const result=await opts.resolveAccessToken(args)
      ids.push(result.accountId)
      return result
    }})
  },f.pool)
  t.after(()=>shutdown())
  const user={role:'user',content:'offline'}
  const ask=(messages=[user],signal)=>config.streamSimple({...config.models[0],provider},{messages},{sessionId:'session',signal})
  return {...f,ask,user,wire,ids}
}
const limit=()=>{throw Object.assign(Error('limit'),{code:'NATIVE_RATE_LIMITED',status:429})}

test('a manually reactivated sixth slot cools again on 429 and rotates to the fifth slot',async t=>{
  const f=await streamFixture(t,[null,null,null,null,65,80],n=>{if(n===1)limit()})
  const sixth=(await f.pool.status()).pool[5]
  await f.pool.cool(sixth,'gemini-neon')
  await f.pool.use(6)
  assert.equal((await f.ask().result()).stopReason,'stop')
  assert.match(f.ids[0],/^#6-/)
  assert.match(f.ids.at(-1),/^#5-/)
  const data=await f.pool.status()
  assert.equal(data.activeSlot,5)
  assert.equal(data.pool[5].status,'cooldown')
  assert.ok(data.pool[5].cooldownUntil)
})
test('real Pi handler: 429 before output rotates once, replays full history, then resumes delta',async t=>{
  const f=await streamFixture(t,[80,55],n=>{if(n===2)limit()})
  const first=await f.ask().result()
  assert.equal(first.stopReason,'stop',first.errorMessage)
  const messages=[f.user,first,f.user]
  const stream=f.ask(messages)
  const events=[]
  for await(const e of stream)events.push(e.type)
  const second=await stream.result()
  assert.equal(second.stopReason,'stop',second.errorMessage)
  assert.equal(events.filter(x=>x==='start').length,1)
  assert.ok(!events.includes('error'))
  await f.ask([...messages,second,f.user]).result()
  assert.deepEqual(f.wire.map(w=>w.delta),[false,true,false,true])
  assert.ok(f.wire[2].messages>=3)
  assert.notEqual(f.ids[0],f.ids.at(-1))
  assert.equal((await f.pool.status()).activeSlot,2)
})
test('visible error cannot replay, even when another slot is available',async t=>{
  const f=await streamFixture(t,[80,90],async(n,emit)=>{await emit({content:'x'.repeat(4096)});limit()})
  const stream=f.ask()
  const events=[]
  for await(const e of stream)events.push(e.type)
  assert.ok(events.includes('text_delta'))
  assert.equal((await stream.result()).stopReason,'error')
  assert.equal(f.wire.length,1)
})
test('manual move cannot reuse another account lease on a matching session and history',async t=>{
  const f=await streamFixture(t,[80,90],()=>{})
  const first=await f.ask().result()
  await f.pool.use(2)
  const second=await f.ask([f.user,first,f.user]).result()
  assert.equal(second.stopReason,'stop')
  assert.notEqual(f.ids[0],f.ids.at(-1))
  assert.deepEqual(f.wire.map(w=>w.delta),[false,false])
})
test('all limited reports earliest reset; unrelated errors never rotate',async t=>{
  const f=await streamFixture(t,[80,90],limit)
  const error=await f.ask().result()
  assert.equal(f.wire.length,2)
  assert.ok(error.errorMessage.includes(new Date(f.start+3600000).toISOString()),error.errorMessage)
  const g=await streamFixture(t,[80,90],()=>{throw Object.assign(Error('bad'),{code:'BAD_INPUT'})})
  assert.equal((await g.ask().result()).stopReason,'error')
  assert.equal(g.wire.length,1)
})

test('0% without reset retries in 15 minutes for either window, including after 48 hours',async t=>{
  const f=await fixture(t,[{remaining:0,reset:null},{remaining:70,weekly:0,reset:null}])
  await f.pool.refresh()
  await assert.rejects(f.pool.pick('gemini-neon'),err=>err.message.includes(new Date(f.start+900000).toISOString()))
  f.advance(899999)
  await f.pool.refresh()
  assert.deepEqual(f.requests,[1,2])
  f.advance(1)
  await f.pool.refresh()
  assert.deepEqual(f.requests,[1,2,1,2])
  f.advance(48*3600000)
  f.slots[0].remaining=80
  f.slots[1].weekly=90
  assert.equal((await f.pool.refresh()).current.remaining,80)
  assert.deepEqual(f.requests,[1,2,1,2,1,2])
})
test('ambiguous 403, geography, verification, disabled account and cancellation never rotate',async t=>{
  let code
  const f=await streamFixture(t,[80,90],()=>{throw Object.assign(Error('rejected'),{code,status:403})})
  for(code of ['FORBIDDEN','NATIVE_PERMISSION_OR_AUTH','REGION_BLOCKED','VERIFICATION_REQUIRED','ACCOUNT_DISABLED','REQUEST_CANCELLED']){
    const count=f.wire.length
    assert.notEqual((await f.ask().result()).stopReason,'stop')
    assert.equal(f.wire.length,count+1,code)
    assert.equal((await f.pool.status()).pool[0].status,'ready')
  }
  const abort=AbortSignal.abort()
  assert.equal((await f.ask(undefined,abort).result()).stopReason,'aborted')
  assert.equal(f.wire.length,6)
})
test('tool protocol failures cannot expose request data to logs or replay rejected JSON as a call',async t=>{
  const f=await fixture(t,[80])
  const api=await loadConnector()
  const logs=[]
  let cfg,reason='invalid_escape',calls=0
  class Fake{
    async runTurn(){
      calls++
      throw Object.assign(Error('NEVER-SEND'),{code:'INVALID_TOOL_JSON',toolProtocolReason:reason,
        nativeEvidence:{phase:'validate',upstreamMessage:'NEVER-SEND',frameCount:3}})
    }
  }
  configure({on(){},registerProvider(_,c){cfg=c}},{...api,NativeDirectProvider:Fake,
    openDirectTurn(){throw Error('offline')},
    createGeminiStreamHandler:opts=>api.createGeminiStreamHandler({...opts,NativeDirectProvider:Fake}),
    log:(...a)=>logs.push(a)},f.pool)
  for(reason of ['invalid_escape','NEVER-SEND']){
    const before=calls
    const r=await cfg.streamSimple({...cfg.models[0],provider},{messages:[{role:'user',content:'Read tile color'}]}).result()
    assert.ok(calls>before)
    assert.equal(r.stopReason,'error')
    assert.ok(!r.content.some(b=>b.type==='toolCall'))
  }
  assert.doesNotMatch(JSON.stringify(logs),/NEVER-SEND/)
})
test('a non-native resource exhaustion with HTTP 429 cannot be labeled a model rejection',async t=>{
 const f=await streamFixture(t,[80],()=>{throw Object.assign(Error('busy'),{code:'RESOURCE_EXHAUSTED',status:429})})
 assert.match((await f.ask().result()).errorMessage,/#1 请求受限/)
 assert.equal((await f.pool.status()).pool[0].cooldownReason,'rate')
})
test('model rejection does not claim exhausted quota or pin an hours-long cooldown',async t=>{
 const f=await streamFixture(t,[80],()=>{throw Object.assign(Error('down'),{code:'MODEL_DOWNGRADE_REJECTED',status:400})})
 const failure=await f.ask().result()
 assert.match(failure.errorMessage,/#1 模型/)
 assert.match(failure.errorMessage,/#2 未登录/)
 assert.doesNotMatch(failure.errorMessage,/example|private/)
 f.advance(900001)
 assert.equal((await f.pool.pick('gemini-neon')).slot,1)
})
test('a clean connection loss retries once in place and never replays partial work',async t=>{
 for(const testCase of ['recover','repeat','partial','thought','call','abort','wrongModel']){
   const f=await streamFixture(t,[80,90],n=>{
     if(n===2&&testCase==='recover')return
     throw Object.assign(Error('offline'),{code:testCase==='abort'?'REQUEST_CANCELLED':'NATIVE_CONNECTION_FAILED',
      status:502,partialResult:testCase==='partial'?{}:undefined,nativeEvidence:{phase:'open',upstreamHttpStatus:null,grpcStatus:null,
      nativeThoughtBytes:testCase==='thought'?2:0,toolCallCount:testCase==='call'?1:0,observedMode:testCase==='wrongModel'?2:null}})
   })
   const r=await f.ask().result()
   assert.equal(f.wire.length,['recover','repeat'].includes(testCase)?2:1,testCase)
   assert.equal(new Set(f.ids).size,1)
   assert.equal(r.stopReason==='stop',testCase==='recover')
   if(testCase==='repeat')assert.match(r.errorMessage,/连接.*重试|NATIVE_CONNECTION_FAILED|connection/i)
 }
})
test('explicit quota or model rejection retries only the other account, same model',async t=>{
  const cases=['NATIVE_QUOTA_EXHAUSTED','NATIVE_QUOTA_INSUFFICIENT','MODEL_DOWNGRADE_REJECTED','MODEL_NOT_SUPPORTED','RESOURCE_EXHAUSTED']
  for(const code of cases){
    const f=await streamFixture(t,[80,90],n=>{
      if(n===1)throw Object.assign(Error('rejected'),{code,status:code==='RESOURCE_EXHAUSTED'?429:400})
    })
    const msg=await f.ask().result()
    assert.equal(msg.stopReason,'stop',code)
    assert.equal(f.wire.length,2)
    assert.equal(msg.model,'gemini-neon')
    assert.notEqual(f.ids[0],f.ids.at(-1))
  }
})

test('concurrent starts retire a pre-boot empty lock once and serialize cache writers',async t=>{
  const f=await fixture(t,[80])
  const lock=join(f.runtime,'pool.json.lock')
  await writeFile(lock,'')
  const old=new Date(Date.now()-(uptime()+120)*1000)
  await utimes(lock,old,old)
  let active=0
  const pool=createPool({...f.options,async renameCache(from,to){
    assert.equal(++active,1)
    try{
      await new Promise(resolve=>setTimeout(resolve,60))
      await rename(from,to)
    }finally{active--}
  }})
  t.after(()=>pool.dispose())
  await Promise.all(Array.from({length:5},()=>pool.pick('gemini-neon')))
  assert.equal((await pool.state()).activeSlot,1)
  assert.deepEqual((await readdir(f.runtime)).filter(name=>name.includes('.lock')),[])
})

test('live, malformed and newly created locks stay untouched',async t=>{
  const f=await fixture(t,[80])
  const lock=join(f.runtime,'pool.json.lock')
  const old=new Date(Date.now()-(uptime()+120)*1000)
  for (const owner of ['',String(process.pid),'bad']){
    await writeFile(lock,owner)
    if(owner)await utimes(lock,old,old)
    const pick=f.pool.pick('gemini-neon')
    await new Promise(resolve=>setTimeout(resolve,130))
    assert.equal(await readFile(lock,'utf8'),owner)
    await rm(lock)
    await pick
  }
})

test('credential retry rejects denials, ambiguous failures and cyclic causes',()=>{
  const refused={code:'ECONNREFUSED'}
  assert.ok(retryBeforeSend({cause:refused}))
  const cycle={...refused}
  cycle.cause=cycle
  for (const error of [cycle,{status:401},{statusCode:403},{code:'INVALID_GRANT'},
    {response:{status:429}},{name:'AbortError'},{error:'access_denied'}]){
    if(error!==cycle)error.cause=refused
    assert.equal(retryBeforeSend(error),false)
    assert.equal(retryBeforeSend({...refused,cause:error}),false)
  }
})

test('credential warmup retries once and stays bound to the original login',async t=>{
  await Promise.all(['ready','changed','abort','refused'].map(async mode=>{
    const f=await fixture(t,[80])
    let calls=0
    const controller=new AbortController()
    const pool=createPool({...f.options,createMcpAuthManager(args){
      return {...f.options.createMcpAuthManager(args),async getValidCredential(){
        if(++calls===2&&mode==='ready')return {access:'fixture'}
        if(mode==='abort')controller.abort()
        if(mode==='changed')setTimeout(()=>{f.slots[0].epoch=2},50)
        throw Object.assign(Error('not connected'),{code:'ECONNREFUSED'})
      }}
    }})
    t.after(()=>pool.dispose())
    const value=pool.credential(await pool.pick('gemini-neon'),controller.signal)
    if(mode==='ready')assert.equal((await value).accessToken,'fixture')
    else await assert.rejects(value)
    assert.equal(calls,['changed','abort'].includes(mode)?1:2)
  }))
})
