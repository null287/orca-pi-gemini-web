import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,symlinkSync} from 'node:fs'
import {copyFileSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {root,assertSeparate} from '../lib/paths.mjs'
test('a new data folder cannot hide in a project behind a parent link',()=>{
  mkdirSync(join(root,'_scratch'),{recursive:true})
  const dir=mkdtempSync(join(root,'_scratch','link-'))
  const project=join(dir,'project')
  mkdirSync(project)
  symlinkSync(project,join(dir,'alias'),process.platform==='win32'?'junction':'dir')
  for(const leaf of ['data', 'new/account/files']){
    assert.throws(()=>assertSeparate(join(dir,'alias',leaf),project),/DATA_INSIDE_PROJECT/)
    assert.throws(()=>assertSeparate(join(dir,'alias',leaf),'',project),/DATA_INSIDE_PROJECT/)
  }
  assert.deepEqual(readdirSync(project),[])
})
import {launcherText} from '../bin/setup.mjs'

test('Mac launcher quotes spaces and apostrophes; Windows protects percent signs',()=>{
  const mac=launcherText({windows:false,node:'/opt/Node/bin/node',data:"/tmp/Dev's home",target:'/tmp/launch.mjs',project:'/tmp/a $project',terminal:true})
  assert.ok(mac.startsWith('#!/bin/sh\n'))
  assert.ok(mac.includes("Dev'\\''s home"))
  assert.ok(mac.includes("ORCA_PI_WEB_CHAT_DIR='/tmp/a $project'"))
  assert.ok(mac.endsWith(' --terminal "$@"\n'))
  const win=launcherText({windows:true,node:'X:\\test\\node.exe',data:'X:\\50%',target:'X:\\bridge\\launch.mjs',terminal:true})
  assert.ok(win.includes('50%%') && win.includes('--terminal %*'))
  assert.throws(()=>launcherText({target:'bad\nline'}))
})
test('different projects select different homes without writing to either project',()=>{
  const scratch=join(root,'_scratch')
  mkdirSync(scratch,{recursive:true})
  const dir=mkdtempSync(join(scratch,'projects-'))
  function probe(name) {
    const project=join(dir,name)
    mkdirSync(project,{recursive:true})
    const r=spawnSync(process.execPath,['--input-type=module','-e',"import {home} from './lib/paths.mjs'; console.log(home)"],{
      cwd:root,encoding:'utf8',env:{...process.env,USERPROFILE:dir,HOME:dir,ORCA_PI_WEB_HOME:'',ORCA_PI_WEB_PROJECT:project}
    })
    assert.equal(r.status,0)
    assert.deepEqual(readdirSync(project),[])
    return r.stdout.trim()
  }
  assert.equal(probe('alpha'),probe('alpha'))
  assert.notEqual(probe('alpha'),probe('项目 beta'))
})

test('install into an isolated folder with spaces and Unicode, preserve blank source settings',()=>{
  // Make a temporary project copy under _scratch. Both the fake home and project
  // are siblings, just as they would be after extracting the distribution.
  const parent=join(root,'_scratch')
  mkdirSync(parent,{recursive:true})
  const tmp=mkdtempSync(join(parent,'setup-'))
  const home=join(tmp,'测试 数据')
  const project=join(tmp,'source')
  const copy=path=>{
    const dest=join(project,path)
    mkdirSync(dirname(dest),{recursive:true})
    copyFileSync(join(root,path),dest)
  }
  for(const f of ['bin/setup.mjs','bin/launch.mjs','lib/paths.mjs','quota-plugin/orca-plugin.json',
    ...['worker.ts','shared.ts','quota.ts','protocol.ts','panel.tsx'].map(f=>'quota-plugin/src/'+f)]) copy(f)
  for(const p of ['@earendil-works/pi-coding-agent/dist/bundle/cli.js','mcp-gemini-app/extensions/mcp/cli.js']){
    const f=join(project,'node_modules',p)
    mkdirSync(dirname(f),{recursive:true})
    writeFileSync(f,'throw Error("Setup should never execute the client")')
  }
  const run=dir=>spawnSync(process.execPath,['bin/setup.mjs'],{
    encoding:'utf8',cwd:project,env:{...process.env,ORCA_PI_WEB_HOME:dir,HOME:home,USERPROFILE:home}
  })
  assert.notEqual(run(join(project,'runtime')).status,0)
  assert.equal(run(home).status,0)
  assert.equal(run(home).status,0)
  const deployed=join(home,'integration','pi-web-meter')
  assert.ok(readFileSync(join(home,'integration',process.platform==='win32'?'Chat.cmd':'Chat.command'),'utf8').includes('--terminal'))
  const settings=p=>Object.fromEntries(JSON.parse(readFileSync(join(p,'orca-plugin.json'),'utf8')).contributes.settings.map(s=>[s.key,s.default]))
  const after=settings(deployed)
  assert.equal(after.projectRoot,project)
  assert.equal(after.dataHome,home)
  assert.equal(after.nodePath,process.execPath)
  assert.deepEqual(readdirSync(join(home,'auth')),[])
  assert.deepEqual(readdirSync(join(home,'runtime')),[])
  for (const key of ['projectRoot','nodePath','dataHome']) assert.equal(settings(join(project,'quota-plugin'))[key],'')
})
