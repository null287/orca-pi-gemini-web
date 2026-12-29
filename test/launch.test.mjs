import test from 'node:test'
import assert from 'node:assert/strict'
import {launchArgs,prepareEnv} from '../bin/launch.mjs'
import {mkdirSync,mkdtempSync,symlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {root} from '../lib/paths.mjs'
import {spawnSync} from 'node:child_process'
const rpc = ['--mode','rpc']
test('RPC keeps session directories and resume files inside their original scope',()=>{
  const scratch=join(root,'_scratch')
  mkdirSync(scratch,{recursive:true})
  const tmp=mkdtempSync(join(scratch,'resume-'))
  const sessions=join(tmp,'agent','sessions'), dir=join(sessions,'group')
  mkdirSync(dir,{recursive:true})
  symlinkSync(tmp,join(sessions,'redirect'),process.platform==='win32'?'junction':'dir')
  for(const [file,cwd] of [['ok',root],['other',tmp]])
    writeFileSync(join(dir,file+'.jsonl'),JSON.stringify({type:'session',cwd}))
  const child=spawnSync(process.execPath,['--input-type=module','-e',[
    "import {launchArgs} from './bin/launch.mjs'",
    "import assert from 'node:assert/strict'",
    "import {join} from 'node:path'",
    "const home=process.env.ORCA_PI_WEB_HOME, base=join(home,'agent','sessions'), dir=join(base,'group')",
    "const args=(where,file)=>launchArgs(['--mode','rpc','--no-tools',...(file?['--session',join(dir,file+'.jsonl')]:[]),'--session-dir',where])",
    "assert.ok(!args(dir,'ok').includes('--tools'))",
    "assert.ok(args(join(dir,'new')).includes('--session-dir'))",
    "assert.throws(()=>args(dir,'other'))",
    "assert.throws(()=>args(home))",
    "assert.throws(()=>args(join(base,'redirect','new')))",
  ].join('\n')],{cwd:root,env:{...process.env,ORCA_PI_WEB_HOME:tmp,HOME:tmp,USERPROFILE:tmp},windowsHide:true})
  assert.equal(child.status,0,child.stderr.toString())
})
test('standalone terminal selects Auto and never imports caller extensions or a prompt file',()=>{
  const args=launchArgs(['--terminal'])
  assert.equal(args[args.indexOf('--model')+1],'gemini-auto')
  assert.equal(args[args.indexOf('--thinking')+1],'off')
  assert.equal(args.filter(x=>x==='--extension').length,1)
  assert.ok(!args.includes('--mode'))
  for(const bad of [['--mode','rpc'],['--extension','untrusted.js'],['@notes.md'],['--provider','other']])
    assert.throws(()=>launchArgs(['--terminal',...bad]))
  const custom=launchArgs(['--terminal','--model','gemini-helium','--thinking','low','--no-tools'])
  assert.equal(custom[custom.indexOf('--thinking')+1],'low')
  assert.ok(custom.includes('--no-tools'))
})
test('Orca flags, custom provider and discovery',()=>{
  const args=launchArgs([...rpc,'--model','gemini-web/gemini-helium:low','--extension','helper.ts','--no-mcp'])
  assert.equal(args[args.indexOf('--thinking')+1],'low')
  assert.equal(args[args.indexOf('--model')+1],'gemini-helium')
  assert.ok(args.includes('helper.ts'))
  assert.ok(args.includes('--no-approve'))
  assert.ok(launchArgs(['--list-models']).includes('--list-models'))
  const auto=launchArgs([...rpc,'--model','gemini-auto'])
  assert.equal(auto[auto.indexOf('--thinking')+1],'off')
})
test('no other provider, agent directory, key or duplicate model',()=>{
  for (const args of [['--provider','other'],['--agent-dir','x'],['--api-key','x'],['--model','other'],['-m','gemini-neon','--model','gemini-auto'],['--session','bad.jsonl']])
    assert.throws(()=>launchArgs([...rpc,...args]))
})
test('environment drops inherited login and provider overrides',()=>{
  const e={USERPROFILE:'any',OTHER_API_KEY:'placeholder',GEMINI_MCP_AUTH_PATH:'x',NODE_OPTIONS:'x',PI_CODING_AGENT_DIR:'old'}
  prepareEnv(e)
  for(const k of ['OTHER_API_KEY','GEMINI_MCP_AUTH_PATH','NODE_OPTIONS']) assert.ok(!(k in e))
  assert.notEqual(e.PI_CODING_AGENT_DIR,'old')
})
