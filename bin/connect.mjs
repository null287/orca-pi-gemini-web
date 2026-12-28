import {spawnSync} from 'node:child_process'
import {createInterface} from 'node:readline/promises'
import {join,relative,isAbsolute} from 'node:path'
import {Writable} from 'node:stream'
import {readFileSync} from 'node:fs'
import {home,root} from '../lib/paths.mjs'
import {program} from './install.mjs'
import {loginFlow} from '../bridge/accounts.mjs'
import {openPool} from '../bridge/quota.mjs'

const key='local.pi-web-meter'
const plugin=join(home,'integration','pi-web-meter')
const launcher=join(home,'integration','pi-web.cmd')
const local=['--environment','local','--json']

export function approval(result) {
  const data=result?.error?.data
  if (result?.ok!==false || result.error?.code!=='approval_required' ||
    data?.pluginKey!==key || data.action!=='install' || data.isDev!==false ||
    !/^ap1-[a-f0-9]{32}$/.test(data.approvalFingerprint) ||
    data.grants?.execution!=='trusted-worker') return null
  return data
}
function samePath(path) {
  return typeof path==='string' && isAbsolute(path) && relative(plugin,path)===''
}
function invokeOrca(...args) {
  const file=program('orca.exe')
  if (!file) throw Error('Orca CLI unavailable')
  const tail=args[0]==='inspect' ? ['--json'] : local
  const r=spawnSync(file,['plugin',...args,...tail],{cwd:root,windowsHide:true,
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
  if(inspected.status!==0 || !inspected.json?.ok || !info?.valid ||
      info.plugin?.pluginKey!==key || info.plugin?.version!==manifest.version ||
      !/^[a-f0-9]{64}$/.test(info.contentHash)) return 'review'
  const state=()=>{
    const {status,json}=call('list')
    if (status!==0 || !json?.ok || !Array.isArray(json.result?.plugins)) throw Error('Orca not ready')
    const p=json.result.plugins.find(p=>p.pluginKey===key)
    if (!p) return 'absent'
    return p.version===manifest.version && !p.isDev && !p.needsReconsent &&
      p.source?.kind==='local-path' && samePath(p.source.reference) &&
      p.source.contentHash===info.contentHash && ['running','idle'].includes(p.status)?p.status:'review'
  }
  let current=state()
  if(current!=='absent') return current
  show('Pi Web Meter • '+plugin)
  show('Runs local Node code as you. Reads its own settings, stores recent quota history and queries your signed-in slots.')
  show('以当前用户权限运行 Node，读取插件设置、保存额度历史并查询已登录账号。')
  if(!await confirm('Install the meter? / 安装额度面板？')) return 'skipped'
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
    if(!await confirm('Approve exactly these permissions? / 仅批准以上权限？')) return 'skipped'
    r=call(...args,'--approve',request.approvalFingerprint)
  }
  if (r.status!==0 || !r.json?.ok) return 'review'
  return state()
}

function localAction(command,value) {
  const shell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const result=spawnSync(shell,['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; "+command],{windowsHide:true,stdio:'ignore',
    env:{...process.env,BRIDGE_LOCAL_VALUE:value},timeout:15000})
  return result.status===0
}

async function signIn(confirm,show) {
  const pool=await openPool()
  try {
    let slot=(await pool.status('gemini-auto')).pool[0]
    if (slot.status==='signed-out') {
      show('Gemini Web #1 • https://gemini.google.com/')
      show('Login sends acceptance of the Gemini terms to Google. Prompts and tool results can be stored by the web service.')
      show('登录会向 Google 提交条款接受确认。网页服务可能保存对话和工具结果。请先阅读适用条款。')
      if (!await confirm('Accept Gemini terms and open the browser? / 同意条款并打开浏览器？')) return 'skipped'
      const output=new Writable({write(chunk,_encoding,done){
        const line=chunk.toString()
        const link=line.split('\n').find(x=>x.startsWith('https://accounts.google.com/'))
        if (link && localAction('Start-Process -FilePath $env:BRIDGE_LOCAL_VALUE',link)) {
          show('Finish login in your browser. / 请在本机浏览器完成登录。')
        } else process.stderr.write(line)
        done()
      }})
      const result=await loginFlow(1,{pool,terminal:true,acceptTerms:true,output})
      if(result!==0) return 'incomplete'
      slot=(await pool.status('gemini-auto')).pool[0]
    }
    return loginStatus(slot)
  } finally {pool.dispose()}
}
export function loginStatus(slot) {
  if(['exhausted','cooldown'].includes(slot?.status)) return slot.status
  if(slot?.status!=='ready') return 'incomplete'
  return slot.current && slot.weekly && !slot.stale ? 'local-reading' : 'signed-in'
}

export async function connect() {
  if(process.env.ORCA_CLI_CWD || !process.stdin.isTTY || !process.stdout.isTTY || !process.stderr.isTTY){
    console.error('Open Connect.cmd in a private terminal / 请在本机独立窗口打开 Connect.cmd。')
    return 2
  }
  const show=console.log
  const confirm=async label=>{
    const prompt=createInterface({input:process.stdin,output:process.stdout})
    try {return /^y(es)?$/i.test((await prompt.question(label+' [y/N] ')).trim())}
    finally { prompt.close() }
  }
  show('Orca • Pi • Gemini Web   |   Local setup / 本机配置')
  show('Use a private terminal. Do not share this window. / 请勿分享此窗口。')
  const login=await signIn(confirm,show).catch(()=> 'incomplete')
  show('Slot #1 / 槽位 #1: '+login)
  if (login==='incomplete') show('Check login and terms in INSTALL.md. / 登录未完成，请查看 INSTALL.md。')
  const command=/\s/.test(launcher)?'"'+launcher+'"':launcher
  show('\nSettings → Agents → Pi → Command / 设置 → 智能体 → 点击 Pi → 命令')
  show('Save the previous value. Paste this command and press Enter. / 记下原值，粘贴以下命令，回车保存。')
  show(command)
  if(await confirm('Copy this path to the clipboard? / 复制路径到剪贴板？')){
    show(localAction('Set-Clipboard -Value $env:BRIDGE_LOCAL_VALUE',command)
      ? 'Copied / 已复制' : 'Copy the path above manually. / 请手动复制上面的路径。')
  }
  const meter=await panel(invokeOrca,confirm,show).catch(()=> 'review')
  show('Meter / 面板: '+meter)
  if(meter==='review' || meter==='absent'){
    show('Check the plugin in Orca. See INSTALL.md. / 面板待核对，请看 INSTALL.md。')
  }
  show('Open a NEW Pi chat, select gemini-web/gemini-auto and try a harmless message. Refresh Gemini Web in the status bar.')
  show('在空白工作区新建 Pi 聊天，选 gemini-web/gemini-auto，用无敏感内容的短句确认回包，再刷新底栏。')
  show('Manual checks required. / 向导没有代发消息，Pi 设置和在线回包仍需本人确认。')
  return ['signed-in','local-reading'].includes(login) && meter==='running' ? 0 : 3
}
if (import.meta.main) {
  try { process.exitCode=await connect() }
  catch { console.error('Setup paused / 设置已暂停。See INSTALL.md.');process.exitCode=1 }
}
