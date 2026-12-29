import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {home,root} from '../lib/paths.mjs'
import {validateLock} from '../bin/install.mjs'
import {panel,loginStatus,approval,wizard} from '../bin/connect.mjs'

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
  for (const ask of [[false],[true,false],[],['yes'],[true,'yes'],[true]]) {
    const skip=await simulate({ask})
    assert.equal(skip.result,'skipped')
    assert.ok(!skip.calls.some(a=>a.includes('--approve')))
  }
})
test('never trust mismatched approval details, arbitrary flags, stale approvals or different sources',async()=>{
  for (const edit of [{name:'Different'}, {pluginKey:'other'}, {isDev:true}, {action:'update'},
     {source:{kind:'git'}},{contentIdentity:'c'.repeat(64)}, {version:'2.0.0'},
     {source:{kind:'local-path',path:root}},{approvalFingerprint:[fp]},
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
const signedOut={slot:1,status:'signed-out',account:'#1'}
const ready={slot:1,status:'ready',account:'#1-0123456789ab'}
const link='https://accounts.google.com/o/oauth2/auth?response_type=code&state=test&redirect_uri=http%3A%2F%2F127.0.0.1%3A1234'
const cli=join(root,'fixture','orca')
async function guide({platform='darwin',terminalOnly=true,rows=[signedOut],ask=[true],
  start={},finish={},openStatus=0,activeSlot=1}={}){
  const calls=[],prompts=[],lines=[],logins=[]
  let reads=0,lookups=0
  const code=await wizard({platform,terminalOnly,
    show:line=>lines.push(line),confirm:label=>{prompts.push(label);return ask.shift()},
    open:async()=>({status:async()=>({activeSlot,pool:reads++?[ready]:rows}),dispose(){}}),
    login:async(slot,{acceptTerms,output})=>{
      logins.push({slot,acceptTerms})
      const event={slot,flowId:'test'}
      output.write(JSON.stringify({...event,event:'ready',authorizationUrl:link,...start})+'\n')
      output.write(JSON.stringify({...event,event:'completed',duplicateSlot:null,...finish})+'\n')
      return 0
    },
    find:()=>{lookups++;return cli},
    run:(file,args,options)=>{
      calls.push({file,args,input:options.input})
      if(file!==cli)return {status:openStatus}
      const result=args[1]==='inspect'?{valid:true,plugin:{pluginKey:key,version},contentHash:hash}:{plugins:[installed]}
      return {status:0,stdout:JSON.stringify(ok(result).json)}
    }
  })
  return {code,lines,calls,prompts,logins,lookups}
}
test('terminal login requires consent and never touches Orca or the clipboard',async()=>{
  for(const platform of ['win32','darwin']){
    const f=await guide({platform,rows:[ready]})
    assert.equal(f.code,0)
    assert.equal(f.lookups,0)
    assert.deepEqual([f.calls,f.prompts,f.logins],[[],[],[]])
    assert.ok(f.lines.includes(join(home,'integration',platform==='win32'?'Chat.cmd':'Chat.command')))
    assert.doesNotMatch(f.lines.join('\n'),/Settings|Meter/)
  }
  for(const ask of [[],[false],['yes']]){
    const f=await guide({ask})
    assert.equal(f.code,3)
    assert.deepEqual([f.calls,f.logins],[[],[]])
  }
  const f=await guide()
  assert.equal(f.code,0)
  assert.deepEqual(f.logins,[{slot:1,acceptTerms:true}])
  assert.deepEqual(f.calls,[{file:'/usr/bin/open',args:[link],input:undefined}])
  assert.ok(!f.lines.includes(link))
  assert.ok((await guide({openStatus:1})).lines.includes(link))
})
test('wrong slot, duplicate account, aborted or unrelated flow never produce a successful login',async()=>{
  const other=await guide({activeSlot:2})
  assert.equal(other.code,3)
  assert.deepEqual(other.logins,[])
  assert.match(other.lines.join('\n'),/INSTALL\.md#adapt/)
  for(const rows of [[{...ready,slot:2}],[{...ready,account:'#2-0123456789ab'}],
    [ready,{slot:2,account:'#2-0123456789ab',status:'ready'}]]){
    const f=await guide({rows})
    assert.equal(f.code,3)
    assert.deepEqual(f.logins,[])
  }
  for(const finish of [{event:'cancelled'},{slot:2},{duplicateSlot:2},{flowId:'different'}]){
    assert.equal((await guide({finish})).code,3)
  }
})
test('never launch or echo callbacks, unknown origins, credentials or mismatched login events',async()=>{
  for(const start of [{slot:2},...['http://localhost:1234/?code=private',
    link.replace('.com/','.com.invalid/'),link.replace('/o/oauth2/auth','/profile'),
    link.replace('127.0.0.1','example.invalid'),link+'&access_token=private',
    link+'&state=private',link+'#private'].map(authorizationUrl=>({authorizationUrl}))]){
    const f=await guide({start,openStatus:1})
    assert.equal(f.code,3)
    assert.deepEqual(f.calls,[])
    assert.doesNotMatch(f.lines.join('\n'),/private[&#]|code=|accounts\.google|access_token=/)
  }
})
test('full setup uses the platform launcher and one absolute Orca CLI, clipboard is opt-in',async()=>{
  for(const platform of ['darwin','win32']){
    const f=await guide({platform,terminalOnly:false,rows:[ready],ask:[false]})
    assert.equal(f.code,0)
    assert.equal(f.lookups,1)
    assert.ok(f.lines.some(line=>line.includes(join(home,'integration',platform==='win32'?'pi-web.cmd':'pi-web'))))
    assert.deepEqual(f.calls.map(({file,args})=>[file,...args]),[
      [cli,'plugin','inspect',path,'--json'],[cli,'plugin','list','--environment','local','--json']])
  }
  const copied=await guide({terminalOnly:false,rows:[ready],ask:[true]})
  const launcher=join(home,'integration','pi-web')
  assert.deepEqual(copied.calls[0],{file:'/usr/bin/pbcopy',args:[],input:/\s/.test(launcher)?'"'+launcher+'"':launcher})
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
  for(const args of [[],['--terminal-only'],['--terminal-only','--approve'],['--accept-terms']]){
    const silent=run('connect.mjs',args)
    assert.equal(silent.status,2)
    assert.doesNotMatch(silent.stdout+silent.stderr,/accounts\.google\.com/)
  }
  const sentinel=join(dir,'untouched')
  writeFileSync(sentinel,'safe')
  const forwarded=run('install.mjs',['--prepare'],{ORCA_CLI_CWD:dir})
  assert.notEqual(forwarded.status,0)
  assert.equal(readFileSync(sentinel,'utf8'),'safe')
})
