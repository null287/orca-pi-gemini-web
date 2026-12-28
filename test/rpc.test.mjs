import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {root} from '../lib/paths.mjs'

test('real Pi RPC discovers the three web models without a login or a prompt',async()=>{
  const scratch=join(root,'_scratch')
  mkdirSync(scratch,{recursive:true})
  const tmp=mkdtempSync(join(scratch,'rpc-'))
  const child=spawn(process.execPath,[join(root,'bin','launch.mjs'),'--mode','rpc','--no-session','--no-tools'],{
    cwd:tmp,env:{...process.env,ORCA_PI_WEB_HOME:tmp,USERPROFILE:tmp,HOME:tmp},windowsHide:true,stdio:'pipe'
  })
  let errors=''
  child.stderr.on('data',d=>{errors=(errors+d).slice(-1600)})
  const input=createInterface({input:child.stdout})
  const timeout=setTimeout(()=>child.kill(),90000)
  try {
    const responses=new Map()
    for (const type of ['get_state','get_available_models'])
      child.stdin.write(JSON.stringify({id:type,type})+'\n')
    for await (const line of input) {
      if (!line.startsWith('{')) continue
      const value=JSON.parse(line)
      if (value.type!=='response') continue
      assert.ok(value.success,value.error)
      responses.set(value.id,value.data)
      if (responses.size===2) break
    }
    assert.equal(responses.size,2,errors)
    assert.equal(responses.get('get_state').model?.provider,'gemini-web',errors)
    const models=responses.get('get_available_models').models.filter(x=>x.provider==='gemini-web')
    assert.deepEqual(models.map(x=>x.id).sort(),['gemini-auto','gemini-helium','gemini-neon'])
  } finally {
    clearTimeout(timeout)
    input.close()
    child.stdin.end()
    child.kill()
  }
})
