import test from 'node:test'
import assert from 'node:assert/strict'
import {launchArgs,prepareEnv} from '../bin/launch.mjs'
const rpc = ['--mode','rpc']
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
