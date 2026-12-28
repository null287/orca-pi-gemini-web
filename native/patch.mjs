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
const base='d785a30f152398afcc3be6f59f7c3c41b3a38d4c'
if(realpathSync(git('rev-parse','--show-toplevel'))!==cwd || git('rev-parse','HEAD')!==base)
  throw Error('Expected a separate checkout of Orca 1.4.324 at '+base)
if(action!=='reverse' && git('status','--porcelain')) throw Error('Use a clean source checkout')
const args = [...(action==='reverse'?['--reverse']:[]),join(import.meta.dirname,'orca-1.4.324.patch')]
git('apply','--check',...args)
if(action!=='check') git('apply',...args)
console.log('OK',action)
