import {execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {realpathSync} from 'node:fs'
const [action, source, ...rest] = process.argv.slice(2)
if (!source || rest.length || !['check','apply','reverse'].includes(action))
  throw Error('Usage: node native/patch.mjs check|apply|reverse <Orca source root>')
const cwd=realpathSync(resolve(source))
const env={...process.env}
for(const k in env) if(/^GIT_/i.test(k)) delete env[k]
const git = (...args)=>execFileSync('git',['--no-optional-locks',...args],{cwd,env,encoding:'utf8'}).trim()
const versions=new Map([
  ['d785a30f152398afcc3be6f59f7c3c41b3a38d4c','1.4.324'],
  ['34283ef696c52425cdcc9b72a966585890ca8aef','1.4.327'],
  ['5295be1d143c49f3fa2756b27820b05b69a9fdff','1.4.329']
])
const version=versions.get(git('rev-parse','HEAD'))
if(realpathSync(git('rev-parse','--show-toplevel'))!==cwd || !version)
  throw Error('Use a separate, supported Orca source checkout ('+[...versions.values()].join(', ')+'). For other versions use the independent Pi Web Meter plugin.')
if(action!=='reverse' && git('status','--porcelain')) throw Error('Use a clean source checkout')
const args = [...(action==='reverse'?['--reverse']:[]),join(import.meta.dirname,'orca-'+version+'.patch')]
git('apply','--check',...args)
if(action!=='check') git('apply',...args)
console.log('OK',version,action)
