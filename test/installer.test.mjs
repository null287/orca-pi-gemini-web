import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {home,root} from '../lib/paths.mjs'
import {validateLock} from '../bin/install.mjs'
import {panel,loginStatus,approval} from '../bin/connect.mjs'

const key='local.pi-web-meter'
const path=join(home,'integration','pi-web-meter')
const manifest=JSON.parse(readFileSync(join(root,'quota-plugin','orca-plugin.json')))
const {name,version}=manifest
const hash='f'.repeat(64)
const fp='ap1-'+'b'.repeat(32)
const source={kind:'local-path',reference:path,contentHash:hash}
const installed={pluginKey:key,version,isDev:false,needsReconsent:false,status:'running',source}
const request={action:'install',pluginKey:key,name,version,isDev:false,contentIdentity:hash,
  source:{kind:'local-path',path},approvalFingerprint:fp,grants:{execution:'trusted-worker'}}
const ok=result=>({status:0,json:{ok:true,result}})
const reject=data=>({status:3,json:{ok:false,error:{code:'approval_required',data}}})
async function simulate({present=null,ask=[true,true],data=request,after=installed}={}){
  const calls=[],prompts=[]
  let current=present
  const result=await panel((...args)=>{
    calls.push(args)
    if(args[0]==='inspect') return ok({valid:true,plugin:{pluginKey:key,version},contentHash:hash})
    if(args[0]==='list') return ok({plugins:current?[current]:[]})
    assert.equal(args[0],'install')
    assert.equal(args[1],path)
    if(args.length===2) return reject(data)
    assert.deepEqual(args.slice(2),['--approve',fp])
    current=after
    return ok({})
  },async label=>{prompts.push(label);return ask.shift()},()=>{})
  return {result,calls,prompts}
}
test('install requires separate consent before the exact inspected fingerprint is sent',async()=>{
  const f=await simulate()
  assert.equal(f.result,'running')
  assert.equal(f.prompts.length,2)
  assert.deepEqual(f.calls.map(x=>x[0]),['inspect','list','install','install','list'])
  for (const ask of [[false],[true,false]]) {
    const skip=await simulate({ask})
    assert.equal(skip.result,'skipped')
    assert.ok(!skip.calls.some(a=>a.includes('--approve')))
  }
})
test('never trust mismatched approval details, arbitrary flags, stale approvals or different sources',async()=>{
  for (const edit of [{name:'Different'}, {pluginKey:'other'}, {isDev:true}, {action:'update'},
     {source:{kind:'git'}},{contentIdentity:'c'.repeat(64)}, {version:'2.0.0'},
     {approvalFingerprint:fp+' --extra'}, {grants:{execution:'other'}}]){
    const result=await simulate({data:{...request,...edit}})
    assert.equal(result.result,'review')
    assert.equal(result.prompts.length,1)
    assert.ok(!result.calls.some(a=>a.includes('--approve')))
  }
  assert.equal(approval({ok:false,error:{code:'approval_stale',data:request}}),null)
})
test('existing installs are preserved, with idle, mismatched path or unavailable state reported',async()=>{
  for (const [edit,expected] of [[{},'running'],[{status:'idle'},'idle'],
     [{status:'pending'},'review'],[{status:'disabled'},'review'],[{isDev:true},'review'],
     [{source:{...source,reference:root}},'review'],[{source:{...source,contentHash:'old'}},'review'],
     [{version:'old'},'review'],[{needsReconsent:true},'review']]){
    const r=await simulate({present:{...installed,...edit}})
    assert.equal(r.result,expected)
    assert.equal(r.prompts.length,0)
    assert.equal(r.calls.length,2)
  }
  assert.equal((await simulate({after:null})).result,'absent')
})
test('cancelled, cooled, exhausted and stale readings do not count as a fresh login with quota',()=>{
  const row={current:{remaining:50},weekly:{remaining:10},status:'ready'}
  assert.equal(loginStatus(row),'local-reading')
  assert.equal(loginStatus({...row,stale:true}),'signed-in')
  for(const status of ['cooldown','exhausted'])assert.equal(loginStatus({...row,status}),status)
  for(const status of ['signed-out','unavailable','terms']) assert.equal(loginStatus({...row,status}),'incomplete')
})
test('fresh installer checks registered dependency origins and pinned versions',()=>{
  const pkg=JSON.parse(readFileSync(join(root,'package.json')))
  const lock=JSON.parse(readFileSync(join(root,'package-lock.json')))
  validateLock(pkg,lock)
  for(const edit of [{resolved:'https://example.invalid/a'},{integrity:''},{version:'0'}]){
    const bad=structuredClone(lock)
    Object.assign(bad.packages['node_modules/mcp-gemini-app'],edit)
    assert.throws(()=>validateLock(pkg,bad))
  }
})
test('piped input cannot accept terms, run a forwarded install or replace an unmanaged folder',()=>{
  const scratch=join(root,'_scratch')
  mkdirSync(scratch,{recursive:true})
  const dir=mkdtempSync(join(scratch,'wizard-'))
  const env={...process.env,ORCA_PI_WEB_HOME:dir,HOME:dir,USERPROFILE:dir}
  const run=(cmd,args,extra={})=>spawnSync(process.execPath,[join(root,'bin',cmd),...args],
    {cwd:dir,env:{...env,...extra},input:'y\ny\ny\n',encoding:'utf8'})
  const silent=run('connect.mjs',[])
  assert.equal(silent.status,2)
  assert.ok(!silent.stdout.includes('accounts.google.com'))
  const sentinel=join(dir,'untouched')
  writeFileSync(sentinel,'safe')
  const forwarded=run('install.mjs',['--prepare'],{ORCA_CLI_CWD:dir})
  assert.notEqual(forwarded.status,0)
  assert.equal(readFileSync(sentinel,'utf8'),'safe')
})
