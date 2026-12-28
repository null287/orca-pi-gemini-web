import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,readFileSync,readdirSync} from 'node:fs'
import {copyFileSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {root} from '../lib/paths.mjs'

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
  const settings=p=>Object.fromEntries(JSON.parse(readFileSync(join(p,'orca-plugin.json'),'utf8')).contributes.settings.map(s=>[s.key,s.default]))
  const after=settings(deployed)
  assert.equal(after.projectRoot,project)
  assert.equal(after.dataHome,home)
  assert.equal(after.nodePath,process.execPath)
  assert.deepEqual(readdirSync(join(home,'auth')),[])
  assert.deepEqual(readdirSync(join(home,'runtime')),[])
  for (const key of ['projectRoot','nodePath','dataHome']) assert.equal(settings(join(project,'quota-plugin'))[key],'')
})
