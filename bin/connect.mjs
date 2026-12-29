import {spawnSync} from 'node:child_process'
import {createInterface} from 'node:readline/promises'
import {join,relative,isAbsolute} from 'node:path'
import {PassThrough,Writable} from 'node:stream'
import {readFileSync} from 'node:fs'
import {home,root} from '../lib/paths.mjs'
import {findOrca} from './install.mjs'
import {loginFlow} from '../bridge/accounts.mjs'
import {openPool} from '../bridge/quota.mjs'

const key='local.pi-web-meter'
const plugin=join(home,'integration','pi-web-meter')
const local=['--environment','local','--json']
const help='For project-specific help, share only the status with your installer agent. Never share links or credentials. / 请安装智能体按项目排查时，只提供状态，勿分享授权链接或凭据。见 INSTALL.md#adapt。'

export function approval(result) {
  const data=result?.error?.data
  if (result?.ok!==false || result.error?.code!=='approval_required' ||
    data?.pluginKey!==key || data.action!=='install' || data.isDev!==false ||
    typeof data.approvalFingerprint!=='string' || !/^ap1-[a-f0-9]{32}$/.test(data.approvalFingerprint) ||
    data.grants?.execution!=='trusted-worker') return null
  return data
}
function samePath(path) {
  return typeof path==='string' && isAbsolute(path) && relative(plugin,path)===''
}
function invokeOrca(file,run,...args) {
  if (!file || !isAbsolute(file)) throw Error('Orca CLI unavailable')
  const tail=args[0]==='inspect' ? ['--json'] : local
  const r=run(file,['plugin',...args,...tail],{cwd:root,windowsHide:true,
    timeout:120000,encoding:'utf8',maxBuffer:4*1024*1024})
  if (r.error) throw r.error
  for(const stream of [r.stdout,r.stderr]){
    try {return {status:r.status,json:JSON.parse(stream)}} catch {}
  }
  throw Error('No Orca JSON response')
}
export async function panel(call,confirm,show) {
  const manifest=JSON.parse(readFileSync(join(root,'quota-plugin','orca-plugin.json'),'utf8'))
  const inspected=call('inspect',plugin)
  const info=inspected.json?.result
  if(inspected.status!==0 || inspected.json?.ok!==true || info?.valid!==true ||
      info.plugin?.pluginKey!==key || info.plugin?.version!==manifest.version ||
      typeof info.contentHash!=='string' || !/^[a-f0-9]{64}$/.test(info.contentHash)) return 'review'
  const state=()=>{
    const {status,json}=call('list')
    if (status!==0 || json?.ok!==true || !Array.isArray(json.result?.plugins)) throw Error('Orca not ready')
    const matches=json.result.plugins.filter(p=>p.pluginKey===key)
    if (matches.length>1) return 'review'
    const [p]=matches
    if (!p) return 'absent'
    return p.version===manifest.version && !p.isDev && !p.needsReconsent &&
      p.source?.kind==='local-path' && samePath(p.source.reference) &&
      p.source.contentHash===info.contentHash && ['running','idle'].includes(p.status)?p.status:'review'
  }
  const current=state()
  if(current!=='absent') return current
  show('Pi Web Meter • '+plugin)
  show('Runs local Node code as you. Reads its own settings, stores recent quota history and queries your signed-in slots.')
  show('以当前用户权限运行 Node，读取插件设置、保存额度历史并查询已登录账号。')
  if(await confirm('Install the meter? / 安装额度面板？')!==true) return 'skipped'
  const args=['install',plugin]
  let r=call(...args)
  if(r.status===3){
    const request=approval(r.json)
    if (!request) return 'review'
    if (request.version!==manifest.version || request.name!==manifest.name ||
      request.source?.kind!=='local-path' || !samePath(request.source.path) ||
      request.contentIdentity!==info.contentHash) return 'review'
    show(JSON.stringify({pluginKey:key,name:request.name,version:request.version,
      grants:request.grants,fingerprint:request.approvalFingerprint},null,2))
    const fingerprint=request.approvalFingerprint
    if(await confirm('Approve exactly these permissions? / 仅批准以上权限？')!==true) return 'skipped'
    r=call(...args,'--approve',fingerprint)
  }
  if (r.status!==0 || r.json?.ok!==true) return 'review'
  return state()
}

function localAction(action,value,platform,run) {
  const options={windowsHide:true,stdio:'ignore',timeout:15000}
  if(platform==='darwin'){
    if(action==='open') return run('/usr/bin/open',[value],options).status===0
    return run('/usr/bin/pbcopy',[],{...options,stdio:['pipe','ignore','ignore'],input:value}).status===0
  }
  if(platform!=='win32') return false
  const command=action==='open' ? 'Start-Process -FilePath $env:BRIDGE_LOCAL_VALUE' :
    'Set-Clipboard -Value $env:BRIDGE_LOCAL_VALUE'
  const shell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  return run(shell,['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; "+command],{...options,
    env:{...process.env,BRIDGE_LOCAL_VALUE:value}}).status===0
}

// Only accept the connector's public authorization request. Never forward raw
// login output, a redirect callback or an error to the OS or the terminal.
function authorizationLink(value) {
  if(typeof value!=='string' || !/^https:\/\/accounts\.google\.com\/o\/oauth2\/(?:v2\/)?auth\?/.test(value) ||
     /[\s\\#]/.test(value)) return false
  const params=new URL(value).searchParams
  const allowed=['client_id','redirect_uri','response_type','scope','access_type','state',
    'code_challenge','code_challenge_method','prompt']
  for(const [k,v] of params){
    if(!allowed.includes(k) || params.getAll(k).length!==1 || /[@\\\x00-\x1f]/.test(v)) return false
  }
  return params.get('response_type')==='code' && !!params.get('state') &&
    /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}(?:\/[\w/-]*)?$/.test(params.get('redirect_uri'))
}

async function primary(open,show) {
  const pool=await open()
  try {
    const {pool:rows,activeSlot}=await pool.status('gemini-auto')
    const first=rows[0]
    if(first?.slot!==1 || rows.slice(1).some(r=>r.slot===1)) return null
    if(activeSlot!==1){
      show('Another slot is selected. Review your account selection first. / 当前选中的不是槽位 #1，请先核对账号选择。')
      return null
    }
    if(first.status==='signed-out') return first
    if(!/^#1-[a-f0-9]{12}$/.test(first.account) ||
       rows.slice(1).some(r=>r.account?.slice(2)===first.account.slice(2))) return null
    if(rows.slice(1).some(r=>r.status==='ready')){
      show('Pi can switch accounts automatically. / 多个槽位可用，Pi 可能自动切换账号，请确认它们都可以接收对话。')
    }
    return first
  } finally {pool.dispose()}
}

async function signIn({confirm,show,platform,run,open,login}) {
  const slot=await primary(open,show)
  if(slot?.status!=='signed-out') return loginStatus(slot)
  show('Gemini Web #1 • https://gemini.google.com/')
  show('Login sends acceptance of the Gemini terms to Google. Prompts and tool results can be stored by the web service.')
  show('登录会向 Google 提交条款接受确认。网页服务可能保存对话和工具结果。请先阅读适用条款。')
  if(await confirm('Accept Gemini terms and open the browser? / 同意条款并打开浏览器？')!==true) return 'skipped'

  // Use structured events to distinguish cancellation (also exit 0) from
  // completion. Only the connector's loopback listener may receive a callback.
  const input=new PassThrough()
  let flowId,completed=false,invalid=false
  const output=new Writable({write(chunk,_encoding,done){
    try {
      const msg=JSON.parse(chunk.toString())
      if(invalid || msg.slot!==1 || !msg.flowId || (flowId && msg.flowId!==flowId)) throw Error()
      if(msg.event==='ready'){
        if(flowId || !authorizationLink(msg.authorizationUrl)) throw Error()
        flowId=msg.flowId
        show('Finish login in your browser. Ctrl+C cancels. / 请在本机浏览器完成登录，按 Ctrl+C 取消。')
        if(!localAction('open',msg.authorizationUrl,platform,run)) show(msg.authorizationUrl)
      }else if(msg.event==='completed' && flowId && msg.duplicateSlot===null) completed=true
    } catch {invalid=true;input.end()}
    done()
  }})
  try {
    const result=await login(1,{terminal:false,acceptTerms:true,input,output})
    if(result!==0 || invalid || !completed) return 'incomplete'
    return loginStatus(await primary(open,show))
  } finally {input.destroy();output.destroy()}
}
export function loginStatus(slot) {
  if(['exhausted','cooldown'].includes(slot?.status)) return slot.status
  if(slot?.status!=='ready') return 'incomplete'
  return slot.current && slot.weekly && !slot.stale ? 'local-reading' : 'signed-in'
}

export async function wizard({terminalOnly,platform,confirm,show,run,open,login,find}) {
  const win=platform==='win32'
  show('Pi • Gemini Web   |   Local setup / 本机配置')
  show('Use a private terminal. Do not share this window. / 请勿分享此窗口。')
  const result=await signIn({confirm,show,platform,run,open,login}).catch(()=> 'incomplete')
  const ready=['signed-in','local-reading'].includes(result)
  show('Slot #1 / 槽位 #1: '+result)
  if(result==='incomplete'){
    show('Check login, duplicate slots and terms in INSTALL.md. / 请检查登录、重复槽位和条款，见 INSTALL.md。')
    show(help)
  }
  if(terminalOnly){
    show('After signing in, open this file to start Pi / 登录成功后，双击下方文件启动 Pi。')
    show(join(home,'integration',win?'Chat.cmd':'Chat.command'))
    show('No test message was sent. / 向导没有代发消息。')
    return ready ? 0 : 3
  }
  const launcher=join(home,'integration',win?'pi-web.cmd':'pi-web')
  const command=/\s/.test(launcher)?'"'+launcher+'"':launcher
  show('\nSettings → Agents → Pi → Command / 设置 → 智能体 → 点击 Pi → 命令')
  show('Save the previous value. Paste this command and press Enter. / 记下原值，粘贴以下命令，回车保存。')
  show(command)
  if(await confirm('Copy this path to the clipboard? / 复制路径到剪贴板？')===true){
    show(localAction('copy',command,platform,run)
      ? 'Copied / 已复制' : 'Copy the path above manually. / 请手动复制上面的路径。')
  }
  const file=find()
  const meter=await panel((...args)=>invokeOrca(file,run,...args),confirm,show).catch(()=> 'review')
  show('Meter / 面板: '+meter)
  if(meter==='review' || meter==='absent'){
    show('Check the plugin in Orca. See INSTALL.md. / 面板待核对，请看 INSTALL.md。')
    if(result!=='incomplete') show(help)
  }
  if(ready){
    show('Open a NEW Pi chat, select gemini-web/gemini-auto and try a harmless message. Refresh Gemini Web in the status bar.')
    show('在空白工作区新建 Pi 聊天，选 gemini-web/gemini-auto，用无敏感内容的短句确认回包，再刷新底栏。')
  }
  show('Manual checks required. / 向导没有代发消息，Pi 设置和在线回包仍需本人确认。')
  return ready && meter==='running' ? 0 : 3
}

export async function connect({terminalOnly=false}={}) {
  if(!['win32','darwin'].includes(process.platform) || process.env.ORCA_CLI_CWD ||
    !process.stdin.isTTY || !process.stdout.isTTY || !process.stderr.isTTY){
    const file=(terminalOnly?'Login':'Connect')+(process.platform==='darwin'?'.command':'.cmd')
    console.error('Use a private local terminal / 请在本机独立窗口打开 '+file+'。')
    return 2
  }
  const confirm=async label=>{
    const prompt=createInterface({input:process.stdin,output:process.stdout})
    try {return /^y(es)?$/i.test((await prompt.question(label+' [y/N] ')).trim())}
    finally { prompt.close() }
  }
  return wizard({terminalOnly,platform:process.platform,confirm,show:console.log,
    run:spawnSync,open:openPool,login:loginFlow,find:findOrca})
}
if (import.meta.main) {
  try {
    const args=process.argv.slice(2)
    if(args.length>1 || (args.length===1 && args[0]!=='--terminal-only')){
      console.error('Usage: node bin/connect.mjs [--terminal-only]')
      process.exitCode=2
    }else process.exitCode=await connect({terminalOnly:args.length===1})
  } catch { console.error('Setup paused / 设置已暂停。'+help);process.exitCode=1 }
}
