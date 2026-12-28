import {createInterface} from 'node:readline'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {openPool,cli,environment} from './quota.mjs'
import {authFile,authRoot,slots,tier} from './pool.mjs'

async function managerFor(authPath){
  const {createMcpAuthManager}=await import(pathToFileURL(join(dirname(cli),'auth.js')).href)
  return createMcpAuthManager({authPath,env:environment(authPath)})
}
async function run(command,env){
  if(command!=='logout')throw Error('无效命令')
  const auth=await managerFor(env.GEMINI_MCP_AUTH_PATH)
  try{
    const status=auth.status()
    if(status.signedIn)auth.logout({expectedAccountEpoch:status.accountEpoch})
  }finally{auth.dispose()}
}
const protectedMessage='主槽位 #1 受保护，无法直接覆盖。'
const errors={
  SLOT_PROTECTED:protectedMessage,
  TERMS_REQUIRED:'登录需要明确同意 Gemini 服务条款。仅在同意后追加 --accept-terms 参数。',
  TERMS_NOT_RECORDED:'本地未收到 Gemini 条款确认回执。该槽位暂不可用，请退出后重新登录。',
  INVALID_SLOT:'请指定槽位 1 至 6。',
  INVALID_CALLBACK_URL:'请粘贴完整的本地回调链接。',
  INVALID_LOGIN_STATE:'回调链接与当前登录不匹配，请重新粘贴。',
  LOGIN_CANCELLED:'已取消登录。',
  LOGIN_DECLINED:'已拒绝登录。',
  OAUTH_FLOW_EXPIRED:'登录已过期，请重新登录。',
  OAUTH_LISTENER_UNAVAILABLE:'无法启动本地回调监听。',
  OAUTH_ACCOUNT_CHANGED:'登录期间账号已变更，请重新登录。',
  OAUTH_LOGIN_FAILED:'登录失败，请重新登录。'
}
function loginError(code,fallback='OAUTH_LOGIN_FAILED'){
  if(typeof code!=='string'||!Object.hasOwn(errors,code))code=fallback
  return {code,message:errors[code]}
}

// Only the public authorization request goes to the UI. Never echo a pasted
// callback, an exception message, a credential or the manager's full status.
function publicRequest(flow){
  const url=new URL(flow.authorizationUrl)
  const params=['client_id','redirect_uri','response_type','scope','access_type','state',
    'code_challenge','code_challenge_method','prompt']
  if(url.origin!=='https://accounts.google.com'||url.username||url.password||url.hash||
     !/^\/o\/oauth2\/(?:v2\/)?auth$/.test(url.pathname)||
     [...url.searchParams].some(([k,v])=>!params.includes(k)||v.includes('@')||v.includes('\\')))
    throw Error()
  return {authorizationUrl:url.href,expiresAt:new Date(flow.expiresAt).toISOString()}
}

async function afterLogin(pool,slot,flow){
  await pool.reset(slot)
  try{await pool.refresh({force:true,only:slot})}catch{/* OAuth has already succeeded. */}
  const {pool:rows}=await pool.status()
  const current=rows[slot-1]
  if(current.status==='terms')throw Object.assign(Error(),{code:'TERMS_NOT_RECORDED'})
  if(['signed-out','unavailable'].includes(current.status))throw Error()
  const hash=row=>/^#[1-6]-([a-f0-9]{12})$/.exec(row.account)?.[1]
  const id=hash(current)
  const duplicate=id&&rows.find(row=>row.slot!==slot&&!['signed-out','unavailable'].includes(row.status)&&hash(row)===id)
  return {plan:tier(current.plan==='--'?flow.subscriptionTier:current.plan),duplicateSlot:duplicate?.slot??null}
}

export async function loginFlow(slot,{pool,root=authRoot,authManager,input=process.stdin,
  output=process.stdout,signals=process,pollMs=250,terminal=false,acceptTerms=false}={}){
  const disposePool=!terminal||!pool
  let flowId='',lines,timer,finished=false,finalizing=false,submitting=false
  const done=Promise.withResolvers()
  function emit(event,fields={}){
    if(!terminal)return output.write(JSON.stringify({event,slot,flowId,...fields})+'\n')
    if(event==='ready'){
      output.write('完成授权会同时接受 Gemini 服务条款。请在本机浏览器打开以下链接，按 Ctrl+C 可取消。\n'+fields.authorizationUrl+'\n')
    }else if(event==='completed'){
      output.write('槽位 #'+slot+' 已登录。'+(fields.duplicateSlot?'该账号也在槽位 #'+fields.duplicateSlot+'。':'')+'\n')
    }else if(fields.message)output.write(fields.message+'\n')
  }
  function finish(flow){
    if(finished)return
    finished=true
    done.resolve(flow)
  }
  function cancel(){finish({state:'cancelled'})}
  function observe(flow){
    if(finished)return
    if(!flow)throw Error()
    if(!finalizing&&['finalizing','completed'].includes(flow.state)){
      finalizing=true
      emit('finalizing')
    }
    if(['completed','cancelled','expired','failed'].includes(flow.state))finish(flow)
  }
  function poll(){
    if(finished)return
    try{observe(authManager.getLoginFlow(flowId))}catch{finish({state:'failed'})}
  }
  async function onLine(line){
    if(finished)return
    let msg
    try{msg=JSON.parse(line)}catch{}
    if(msg?.command==='cancel')return cancel()
    if(submitting||finalizing)return
    if(!flowId||msg?.command!=='callback'||typeof msg.url!=='string'){
      emit('callback-error',loginError('INVALID_CALLBACK_URL'))
      return
    }
    submitting=true
    try{
      const flow=await authManager.completeLoginCallback(flowId,msg.url)
      if(flow)observe(flow)
      else poll()
    }catch(err){
      poll()
      if(!finished&&!finalizing)emit('callback-error',loginError(err?.code,'INVALID_CALLBACK_URL'))
    }finally{submitting=false}
  }
  try{
    if(!slots.includes(slot)){
      slot=null
      emit('failed',loginError('INVALID_SLOT'))
      return 1
    }
    if(acceptTerms!==true){
      emit('failed',loginError('TERMS_REQUIRED'))
      return 1
    }
    if(!authManager){
      const authPath=authFile(slot,root,true)
      authManager=await managerFor(authPath)
    }
    if(slot===1&&authManager.status().signedIn){
      emit('failed',loginError('SLOT_PROTECTED'))
      return 1
    }
    pool??=await openPool()
    signals.on('SIGINT',cancel)
    signals.on('SIGTERM',cancel)
    if(!terminal){
      lines=createInterface({input,terminal:false,crlfDelay:Infinity})
      lines.on('line',onLine).on('close',cancel).on('error',cancel)
      input.on('close',cancel)
      if(input.readableEnded||input.destroyed)cancel()
    }
    output.on('error',cancel)
    if(!finished){
      // beginLogin reserves its listener before awaiting startup. EOF and
      // signals must still be able to release it while startup is pending.
      const start=await Promise.race([authManager.beginLogin({acceptTerms}),done.promise])
      if(!finished){
        if(typeof start.flowId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(start.flowId))throw Error()
        flowId=start.flowId
        emit('ready',publicRequest(start))
        timer=setInterval(poll,pollMs)
      }
    }
    const result=await done.promise
    if(result.state==='completed'){
      emit('completed',await afterLogin(pool,slot,result))
      return 0
    }
    if(result.state==='cancelled'){
      emit('cancelled',loginError('LOGIN_CANCELLED'))
      return 0
    }
    if(result.state==='expired')emit('expired',loginError('OAUTH_FLOW_EXPIRED'))
    else emit('failed',loginError(result.errorCode))
    return 1
  }catch(err){
    emit('failed',loginError(err?.code))
    return 1
  }finally{
    finished=true
    clearInterval(timer)
    lines?.close()
    input.off('close',cancel)
    output.off('error',cancel)
    signals.off('SIGINT',cancel)
    signals.off('SIGTERM',cancel)
    try{authManager?.cancelLogin(flowId||undefined)}finally{
      try{authManager?.dispose()}finally{if(disposePool)pool?.dispose()}
    }
  }
}

export async function accounts(args,options={}){
  const {pool,root=authRoot,execute=run}=options
  const [command,value,flag]=args
  const n=/^[1-6]$/.test(value??'')?Number(value):null
  const acceptTerms=args.length===3&&flag==='--accept-terms'
  if(command==='login-flow')return loginFlow(n,{...options,acceptTerms,terminal:false})
  if(command==='login'&&n&&!acceptTerms)
    throw Object.assign(Error(errors.TERMS_REQUIRED),{code:'TERMS_REQUIRED'})
  if(args.length===1&&command==='status')return pool.status()
  if(args.length<=2&&command==='quota'&&(n||value===undefined)){
    const data=await pool.refresh({force:true,only:n})
    return n?data.pool[n-1]:data
  }
  if(args.length===2&&command==='use'&&(value==='auto'||n))return pool.use(n??value)
  if(n&&((command==='login'&&acceptTerms)||
    (command==='logout'&&(n===1?args.length===3&&flag==='--force':args.length===2)))){
    if(command==='login'&&n===1&&(await pool.status()).pool[0].status!=='signed-out')
      throw Error(protectedMessage)
    if(command==='login'&&!options.execute){
      const code=await loginFlow(n,{...options,acceptTerms,terminal:true,output:options.output??process.stderr})
      if(code)throw Error('登录失败')
      return pool.status()
    }
    const path=authFile(n,root,command==='login')
    await execute(command,environment(path))
    await pool.reset(n)
    return pool.status()
  }
  throw Error('请核对命令。退出主槽位须显式 logout 1 --force')
}
if(import.meta.main&&process.argv[2]==='login-flow'){
  process.exitCode=await accounts(process.argv.slice(2))
}else if(import.meta.main){
  let pool
  try{
    pool=await openPool()
    const result=await accounts(process.argv.slice(2),{pool})
    console.log(JSON.stringify(result,(key,value)=>key==='account'?undefined:value,2))
  }catch(err){
    console.error(err?.code==='TERMS_REQUIRED'
      ? errors.TERMS_REQUIRED+' 用法：node bridge/accounts.mjs login N --accept-terms'
      : '操作失败。请核对槽位、登录、条款和文件权限。槽位 1 受保护。')
    process.exitCode=1
  }finally{pool?.dispose()}
}
