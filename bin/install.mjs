// Local installation only. Preparation never opens a login or accepts permissions.
import {homedir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, renameSync, writeFileSync, rmdirSync} from 'node:fs'
import {dirname, join, isAbsolute, delimiter, basename} from 'node:path'
import {pathToFileURL} from 'node:url'
import {home, root, projectID, projectPath, assertSeparate} from '../lib/paths.mjs'
const win=process.platform==='win32'

const files = [
  'package.json','package-lock.json','.npmrc','SECURITY.md','LICENSE','NOTICE.md',
  'bin/install.mjs','bin/setup.mjs','bin/launch.mjs','bin/doctor.mjs','bin/connect.mjs','lib/paths.mjs',
  'bridge/accounts.mjs','bridge/index.mjs','bridge/pool.mjs','bridge/provider-stream.mjs','bridge/quota.mjs',
  'quota-plugin/orca-plugin.json','test/rpc.test.mjs',
  ...['worker.ts','shared.ts','quota.ts','protocol.ts','panel.tsx'].map(f=>'quota-plugin/src/'+f)
]
const digest = b => createHash('sha256').update(b).digest('hex')
function need(condition, message) { if (!condition) throw Error(message) }
function stat(p) { return lstatSync(p,{throwIfNoEntry:false}) }
function plainFile(p) {
  const st=stat(p)
  need(st?.isFile() && st.nlink===1,'Missing or linked file / 文件缺失或被重定向')
  return readFileSync(p)
}
function safeFolder(p) {
  need(stat(p)?.isDirectory(),'Expected a regular folder / 目录不安全')
}
function checkInputs(base) {
  safeFolder(base)
  const hashes={}
  for (const f of files) {
    const p=join(base,f)
    need(realpathSync(p)===join(realpathSync(base),f),'Redirected source / 检测到路径重定向')
    hashes[f]=digest(plainFile(p))
  }
  return digest(JSON.stringify(hashes))
}
function tree(folder) {
  safeFolder(folder)
  return Object.fromEntries(readdirSync(folder).filter(n=>n!=='.DS_Store').sort().map(name=>{
    const p=join(folder,name)
    return [name,stat(p).isDirectory()?tree(p):digest(plainFile(p))]
  }))
}
export function validateLock(pkg,lock) {
  need(pkg.name==='orca-pi-gemini-web' && lock.lockfileVersion===3 && lock.name===pkg.name,
    'Unexpected project / 项目信息不匹配')
  for (const [key,item] of Object.entries(lock.packages)) {
    if (key) need(item.resolved?.startsWith('https://registry.npmjs.org/') &&
      /^sha512-[a-zA-Z0-9+/]{86}==$/.test(item.integrity),'Unexpected npm origin or integrity / 依赖来源异常')
  }
  for (const [key,version] of Object.entries(pkg.dependencies)) {
    need(lock.packages['node_modules/'+key]?.version===version,'Lock mismatch / 依赖版本不匹配')
  }
}
export function program(name) {
  const dirs=(process.env.PATH||'').split(delimiter).map(x=>x.replace(/^"|"$/g,'')).filter(isAbsolute)
  if (name==='orca.exe') {
    if (process.env.LOCALAPPDATA) dirs.unshift(join(process.env.LOCALAPPDATA,'Programs','orca','resources','bin'))
    const cli=process.env.ORCA_CLI_COMMAND
    if (cli && isAbsolute(cli) && /[\\/]orca\.exe$/i.test(cli) && stat(cli)?.isFile()) return cli
  }
  return dirs.map(d=>join(d,name)).find(p=>stat(p)?.isFile())
}
export function findOrca() {
  if(win) return program('orca.exe')
  const cli=process.env.ORCA_CLI_COMMAND
  const candidates=[
    cli && isAbsolute(cli) && basename(cli)==='orca' ? cli : null,
    '/Applications/Orca.app/Contents/Resources/bin/orca',
    join(homedir(),'Applications/Orca.app/Contents/Resources/bin/orca'),
    '/usr/local/bin/orca','/opt/homebrew/bin/orca',program('orca')
  ]
  for(const p of candidates) {
    if(!p || !existsSync(p))continue
    const info=stat(realpathSync(p))
    if(info?.isFile() && (info.mode & 0o111))return p
  }
}
export function findNpm(node=process.execPath) {
  return [join(dirname(node),'node_modules/npm/bin/npm-cli.js'),
    join(dirname(node),'../lib/node_modules/npm/bin/npm-cli.js'),
    ...(!win && program('npm')?[realpathSync(program('npm'))]:[])]
    .find(f=>basename(f)==='npm-cli.js' && existsSync(f))
}
function run(file,args,cwd,task,env=process.env) {
  const res=spawnSync(file,args,{cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe'],
    encoding:'utf8',timeout:task==='npm ci'?1800000:150000,maxBuffer:4194304})
  if (res.status!==0) {
    const code=res.error?.code ?? res.stderr?.match(/\b(?:E[A-Z_]{3,}|CERT_[A-Z_]+)\b/)?.[0] ?? res.status
    throw Error(task+' failed / 失败 ('+code+'). Check INSTALL.md.')
  }
  return res.stdout
}
function generateCommand(target,script,terminalOnly=false) {
  const option=terminalOnly?' --terminal-only':''
  if(!win) {
    const sh=s=>"'"+s.replaceAll("'","'\\''")+"'"
    const lines=['#!/bin/sh','unset NODE_OPTIONS NODE_PATH',
      'export ORCA_PI_WEB_HOME='+sh(home),
      'export PATH='+sh(dirname(process.execPath))+':"$PATH"',
      sh(process.execPath)+' '+sh(script)+option,'rc=$?',
      'if [ -t 0 ]; then printf "\\nPress Return to close / 按回车关闭 "; read -r answer; fi','exit "$rc"','']
    writeFileSync(target,lines.join('\n'),{flag:'wx',mode:0o700})
    return
  }
  const quote=x=>{
    need(!/["\r\n]/.test(x),'Unsafe launch path')
    return '"'+x.replaceAll('%','%%')+'"'
  }
  writeFileSync(target,[
    '@echo off','setlocal DisableDelayedExpansion','chcp 65001 >nul','set "NODE_OPTIONS="','set "NODE_PATH="',
    'set "ORCA_PI_WEB_HOME='+home.replaceAll('%','%%')+'"',
    quote(process.execPath)+' '+quote(script)+option,'set "RC=%ERRORLEVEL%"','pause','exit /b %RC%',''
  ].join('\r\n'),{flag:'wx'})
}
export function prepare(orca,{terminalOnly=false}={}) {
  need(!process.env.ORCA_CLI_CWD,'Use a local Orca terminal / 请在 Orca 本机终端运行')
  assertSeparate(home,root,projectPath())
  if(projectPath()) {
    process.env.ORCA_PI_WEB_PROJECT=projectPath()
  }
  need(!/["\r\n]/.test(home),'INVALID_HOME')
  if(!terminalOnly){
    need(orca,'ORCA_MISSING: open Orca Desktop / 找不到 Orca。可选择 --terminal 或参考 INSTALL.md')
    run(orca,['--version'],root,'Orca CLI')
  }
  const npm=findNpm()
  need(npm,'NPM_MISSING')
  validateLock(...['package.json','package-lock.json'].map(f=>JSON.parse(plainFile(join(root,f)))))
  const id=checkInputs(root)
  const app=join(home,'app'), out=join(home,'integration'), receipt=join(home,'installation.json')
  mkdirSync(home,{recursive:true,mode:0o700})
  safeFolder(home)
  assertSeparate(home,root,projectPath())
  const lock=join(home,'.installing')
  need(!stat(lock),'Another setup may be running / 安装锁存在，见 INSTALL.md')
  mkdirSync(lock)
  try {
    const node=process.execPath
    const conflict='An existing installation differs. No overwrite / 已有配置不同，未覆盖。See INSTALL.md.'
    if (stat(receipt)) {
      const saved=JSON.parse(plainFile(receipt))
      need(saved.id===id && saved.node===node && saved.project===projectID() && checkInputs(app)===id &&
        digest(JSON.stringify(tree(out)))===saved.integration,conflict)
      if (!terminalOnly) run(orca,['plugin','check',join(out,'pi-web-meter'),'--json'],app,'Orca plugin check')
      console.log('Using existing installation / 复用已验证的安装')
    } else {
      need(!stat(app) && !stat(out),conflict)
      const stage=mkdtempSync(join(home,'.stage-'))
      for (const f of files) {
        mkdirSync(dirname(join(stage,f)),{recursive:true})
        writeFileSync(join(stage,f),plainFile(join(root,f)),{flag:'wx'})
      }
      need(checkInputs(stage)===id,'Source changed / 源码已变化')
      console.log('1/3  Installing locked packages / 正在安装锁定依赖，请稍候')
      const env={}
      for (const [k,v] of Object.entries(process.env)) {
        if (/^(SystemRoot|windir|ComSpec|PATH|PATHEXT|TEMP|TMP|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|HOMEDRIVE|HOMEPATH|LANG|TZ|HTTP_PROXY|HTTPS_PROXY|NO_PROXY|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|ProgramFiles|ProgramData)$/i.test(k)) env[k]=v
      }
      env.npm_config_userconfig=join(stage,'.npmrc')
      env.PATH=[dirname(node),env.PATH||env.Path||''].join(delimiter)
      run(node,[npm,'ci','--ignore-scripts','--prefer-offline','--no-fund','--no-audit','--registry=https://registry.npmjs.org/'],stage,'npm ci',env)
      need(checkInputs(stage)===id,'Project files changed')
      console.log('2/3  Checking Pi RPC offline / 离线验证三种模型')
      run(node,['--test','test/rpc.test.mjs'],stage,'Pi RPC')
      need(!stat(app)&&!stat(out),conflict)
      renameSync(stage,app)
      try {
        run(node,['bin/setup.mjs'],app,'setup')
        generateCommand(join(out,win?'Connect.cmd':'Connect.command'),join(app,'bin','connect.mjs'))
        generateCommand(join(out,win?'Login.cmd':'Login.command'),join(app,'bin','connect.mjs'),true)
        run(node,['bin/doctor.mjs'],app,'doctor')
        if(!terminalOnly) run(orca,['plugin','check',join(out,'pi-web-meter'),'--json'],app,'Orca plugin check')
        const tmp=join(lock,'receipt.tmp')
        writeFileSync(tmp,JSON.stringify({id,node,project:projectID(),integration:digest(JSON.stringify(tree(out)))}),{flag:'wx',mode:0o600})
        need(!stat(receipt),conflict)
        renameSync(tmp,receipt)
      } catch (e) {
        // Only newly created files are moved, never pre-existing login or session data.
        const pending=mkdtempSync(join(home,'.incomplete-'))
        if (stat(join(lock,'receipt.tmp'))) renameSync(join(lock,'receipt.tmp'),join(pending,'receipt.tmp'))
        if (stat(out)) renameSync(out,join(pending,'integration'))
        renameSync(app,join(pending,'app'))
        throw e
      }
    }
    console.log('3/3  Checking local files / 核对本机文件')
    run(node,['bin/doctor.mjs'],app,'doctor')
    return {app,out}
  } finally { rmdirSync(lock) }
}

export function diagnose() {
  assertSeparate(home,root,projectPath())
  const orca=findOrca()
  const receipt=join(home,'installation.json')
  let installation='empty'
  if(stat(receipt)){
    try {
      const saved=JSON.parse(plainFile(receipt))
      installation=saved.id===checkInputs(root)&&saved.project===projectID()&&saved.node===process.execPath&&
        saved.id===checkInputs(join(home,'app'))&&saved.integration===digest(JSON.stringify(tree(join(home,'integration'))))
        ?'matching':'conflict'
    } catch { installation='conflict' }
  } else if(stat(join(home,'app')) || stat(join(home,'integration'))) installation='unmanaged'
  const next=process.env.ORCA_CLI_CWD?'LOCAL_SHELL_REQUIRED':
    stat(join(home,'.installing'))?'CHECK_LOCK':
    !findNpm()?'NPM_MISSING':
    ['conflict','unmanaged'].includes(installation)?'USE_SEPARATE_HOME':
    !orca?'ORCA_MISSING':'READY_TO_PREPARE'
  return {platform:process.platform,arch:process.arch,node:process.versions.node,
    orcaFound:!!orca,projectScoped:!!projectPath(),installation,next}
}
if (import.meta.main) {
  try {
    const [mode,...extra]=process.argv.slice(2)
    need(['win32','darwin'].includes(process.platform) && !extra.length &&
      ['--prepare','--guided','--agent','--terminal','--terminal-only','--check'].includes(mode),'Use Install.cmd or Install.command')
    if(mode==='--check') {
      const report=diagnose()
      console.log(JSON.stringify(report))
      process.exit(report.next==='READY_TO_PREPARE'?0:2)
    }
    const terminalOnly=mode==='--terminal'||mode==='--terminal-only'
    const {app,out}=prepare(terminalOnly?undefined:findOrca(),{terminalOnly})
    console.log('PREPARED | Files ready only / 文件就绪。登录、Pi 命令、插件仍需确认。')
    if (mode==='--agent'||mode==='--terminal') {
      // OAuth and approvals belong to a separate, visible desktop terminal.
      const entry=join(out,(terminalOnly?'Login':'Connect')+(win?'.cmd':'.command'))
      if(win) {
        const shell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
        run(shell,['-NoProfile','-NonInteractive','-Command',
          "$ErrorActionPreference='Stop'; Start-Process -FilePath $env:BRIDGE_CONNECT -WorkingDirectory $env:BRIDGE_FOLDER -WindowStyle Normal"],
          out,'Start local wizard',{...process.env,BRIDGE_CONNECT:entry,BRIDGE_FOLDER:out})
      } else run('/usr/bin/open',['-a','Terminal',entry],out,'Open Terminal')
      console.log('HANDOFF | Continue in the separate local window / 请在本机新窗口继续。')
    } else if (mode==='--guided') {
      const {connect}=await import(pathToFileURL(join(app,'bin','connect.mjs')).href)
      process.exitCode=await connect()
    }
  } catch (err) {
    console.error(err.code?'Setup stopped / 安装停止。'+err.code+' · INSTALL.md':err.message)
    console.error('https://github.com/null287/orca-pi-gemini-web/blob/main/INSTALL.md#adapt')
    process.exitCode=1
  }
}
