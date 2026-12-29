import {readFileSync, writeFileSync, mkdirSync, existsSync, lstatSync, chmodSync} from 'node:fs'
import {join} from 'node:path'
import {root, home, ensureHome, cli, piCli, projectPath, assertSeparate} from '../lib/paths.mjs'

const quote = s => "'" + s.replaceAll("'","'\\''") + "'"
const cmd = s => {
  if (/["\r\n]/.test(s)) throw Error('Invalid launch path')
  return '"' + s.replaceAll('%','%%') + '"'
}
const win = process.platform==='win32'
const out = join(home,'integration')
const pluginDir = join(out,'pi-web-meter')
function folder(p) {
  mkdirSync(p,{recursive:true,mode:0o700})
  if (!lstatSync(p).isDirectory()) throw Error('Unexpected directory link')
}
function put(p, data, executable=false) {
  if (existsSync(p) && (!lstatSync(p).isFile() || lstatSync(p).nlink!==1)) throw Error('Unsafe output')
  writeFileSync(p,data,{mode:executable?0o700:0o600})
  if (executable && !win) chmodSync(p,0o700)
}
export function launcherText({windows=win,node=process.execPath,data=home,target,terminal=false,project=''}) {
  if ([node,data,target,project].some(x=>/[\r\n\0]/.test(x))) throw Error('Unsafe launcher path')
  const args=terminal?' --terminal':''
  if (windows) return ['@echo off','setlocal DisableDelayedExpansion','chcp 65001 >nul',
    'set "NODE_OPTIONS="','set "NODE_PATH="',
    'set "ORCA_PI_WEB_HOME='+data.replaceAll('%','%%')+'"',
    'set "ORCA_PI_WEB_CHAT_DIR='+project.replaceAll('%','%%')+'"',
    cmd(node)+' '+cmd(target)+args+' %*','exit /b %ERRORLEVEL%',''].join('\r\n')
  return ['#!/bin/sh','unset NODE_OPTIONS NODE_PATH',
    'export ORCA_PI_WEB_HOME='+quote(data),'export ORCA_PI_WEB_CHAT_DIR='+quote(project),
    'exec '+quote(node)+' '+quote(target)+args+' "$@"',''].join('\n')
}
export function setup() {
  if (![piCli,cli].every(existsSync)) throw Error('Run npm ci --ignore-scripts')
  assertSeparate(home,root,projectPath())
  const manifest = JSON.parse(readFileSync(join(root,'quota-plugin','orca-plugin.json'),'utf8'))
  const settings = manifest.contributes.settings
  for (const [key,value] of Object.entries({nodePath:process.execPath,projectRoot:root,dataHome:home})) {
    const item = settings.find(s=>s.key===key)
    if (!item || item.default!=='') throw Error('Expected a blank setting for '+key)
    item.default=value
  }
  ensureHome()
  for (const path of [out,pluginDir,join(pluginDir,'src')]) folder(path)
  for (const f of ['worker.ts','shared.ts','quota.ts','protocol.ts','panel.tsx']) {
    put(join(pluginDir,'src',f), readFileSync(join(root,'quota-plugin','src',f)))
  }
  put(join(pluginDir,'orca-plugin.json'),JSON.stringify(manifest,null,2)+'\n')
  const launcher = join(out,win?'pi-web.cmd':'pi-web')
  const target = join(root,'bin','launch.mjs')
  put(launcher,launcherText({target}),true)
  const chat=join(out,win?'Chat.cmd':'Chat.command')
  const project=projectPath()
  put(chat,launcherText({target,terminal:true,project}),true)
  return {launcher,pluginDir,chat}
}
if (import.meta.main) {
  const {launcher,pluginDir,chat} = setup()
  console.log('Terminal / 终端聊天\n'+chat)
  console.log('Orca → 设置 → 智能体 → Pi → 命令\n'+launcher)
  console.log('\n检查和安装额度面板（本机路径，请勿分享）')
  for (const action of ['check','install']) console.log('orca plugin '+action+' '+ (win ? "'"+pluginDir.replaceAll("'","''")+"'" : quote(pluginDir))+(action==='install'?' --environment local':''))
}
