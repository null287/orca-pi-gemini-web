import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFile,spawn} from 'node:child_process'
import {once} from 'node:events'
import {join} from 'node:path'
import {link,mkdir,mkdtemp,readFile,readdir,rm,symlink,writeFile} from 'node:fs/promises'
import {promisify} from 'node:util'
import {root,cli} from '../lib/paths.mjs'
import {environment,openPool} from '../bridge/quota.mjs'

async function sandbox(t){
  const scratch=join(root,'_scratch')
  await mkdir(scratch,{recursive:true})
  const base=await mkdtemp(join(scratch,'pool-home-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const home=join(base,'isolated')
  const foreign=join(base,'foreign.json')
  await writeFile(foreign,'{}')
  // If an inherited path wins, even a read will fail on this unsafe link.
  await link(foreign,join(base,'foreign-link.json'))
  const options={cwd:base,windowsHide:true,env:{...process.env,ORCA_PI_WEB_HOME:home,
    GEMINI_MCP_HOME:base,GEMINI_MCP_AUTH_PATH:foreign}}
  const invoke=async(name,...args)=>JSON.parse((await promisify(execFile)(process.execPath,
    [join(root,'bridge',name+'.mjs'),...args],options)).stdout)
  return {home,foreign,base,options,invoke}
}

test('both login commands require explicit consent before creating a home or opening a listener',async t=>{
  const {base,options}=await sandbox(t)
  for(const name of ['login','login-flow']){
    await assert.rejects(promisify(execFile)(process.execPath,[join(root,'bridge','accounts.mjs'),name,'1'],options),
      err=>err.code===1 && (name==='login'?err.stderr.includes('--accept-terms'):
        JSON.parse(err.stdout).code==='TERMS_REQUIRED') && !(err.stdout+err.stderr).includes('https://'))
  }
  assert.ok(!(await readdir(base)).includes('isolated'))
})

test('first login starts from an absent home, reaches the real loopback listener and stops before authorization',async t=>{
  const {home,foreign,options}=await sandbox(t)
  const child=spawn(process.execPath,[join(root,'bridge','accounts.mjs'),'login','1','--accept-terms'],
    {...options,stdio:['ignore','ignore','pipe']})
  const closed=once(child,'close')
  let ready=false
  const timeout=setTimeout(()=>child.kill(),30000)
  try{
    child.stderr.on('data',data=>{
      // Do not print or persist the randomly generated authorization URL.
      if(data.toString().includes('https://accounts.google.com/')){
        ready=true
        child.kill()
      }
    })
    await closed
    assert.ok(ready,'login 1 failed before producing an authorization URL')
    assert.deepEqual(await readdir(join(home,'auth')),[])
    assert.equal(await readFile(foreign,'utf8'),'{}')
  }finally{clearTimeout(timeout)}
})

test('status and both collector protocols use only their own home',async t=>{
  const {invoke,home,base}=await sandbox(t)
  const status=await invoke('accounts','status')
  assert.deepEqual(status.pool.map(r=>r.status),Array(6).fill('signed-out'))
  assert.equal((await invoke('quota','--collect','--force')).pool.length,6)
  assert.equal((await invoke('quota','--collect',cli)).activeSlot,1)
  assert.equal(JSON.parse(await readFile(join(home,'runtime','pool.json'),'utf8')).pool.length,6)
  await assert.rejects(openPool(join(base,'other.mjs')),/Unexpected connector/)
  assert.throws(()=>environment(''),/credential path/)
})

test('a redirected home cannot supply a credential or receive a snapshot',async t=>{
  const {base,home,invoke}=await sandbox(t)
  const other=join(base,'other')
  await mkdir(other)
  await symlink(other,home,process.platform==='win32'?'junction':'dir')
  await assert.rejects(invoke('accounts','status'))
  await assert.rejects(invoke('quota','--collect'))
  assert.deepEqual(await readdir(other),[])
})
