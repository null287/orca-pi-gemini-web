import {join} from 'node:path'
import {readFileSync, existsSync} from 'node:fs'
import {root, home, cli, piCli} from '../lib/paths.mjs'

const results = []
function check(label, predicate) {
  let ok = false
  try { ok = Boolean(predicate()) } catch {}
  results.push({label,ok})
}
const [major,minor] = process.versions.node.split('.').map(Number)
check('Node.js 24.15+',()=>major>24 || (major===24 && minor>=15))
const read = path => JSON.parse(readFileSync(path,'utf8'))
const pkg = read(join(root,'package.json'))
for (const [name,version] of Object.entries(pkg.dependencies))
  check(name+' '+version,()=>read(join(root,'node_modules',name,'package.json')).version===version)
check('Pi RPC',()=>existsSync(piCli))
check('Gemini connector',()=>existsSync(cli))
check('Bridge modules',()=>['quota','accounts','index','pool'].every(x=>existsSync(join(root,'bridge',x+'.mjs'))))
check('Pi launcher',()=>existsSync(join(home,'integration',process.platform==='win32'?'pi-web.cmd':'pi-web')))
check('Terminal launcher',()=>existsSync(join(home,'integration',process.platform==='win32'?'Chat.cmd':'Chat.command')))
check('Local quota panel',()=>{
  const m = read(join(home,'integration','pi-web-meter','orca-plugin.json'))
  const settings = Object.fromEntries(m.contributes.settings.map(s=>[s.key,s.default]))
  return settings.projectRoot===root && settings.dataHome===home && settings.nodePath===process.execPath
})
for (const {label,ok} of results) console.log(ok?'  OK':'FAIL',label)
if (results.some(x=>!x.ok)) {
  console.error('检查 Node 版本、依赖安装和 npm run setup。')
  process.exitCode=1
} else console.log('本地文件就绪。未检查账号、网络或 Orca 是否启用面板。')
