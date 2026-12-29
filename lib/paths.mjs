import { homedir } from 'node:os'
import { dirname, join, isAbsolute, resolve, relative, basename } from 'node:path'
import { mkdirSync, lstatSync, realpathSync } from 'node:fs'
import {createHash} from 'node:crypto'
export const root = dirname(import.meta.dirname)
// A project-specific home keeps a second installation out of the user's checkout.
// Never scan project files. The hash is a namespace, not an anonymity guarantee.
export function projectPath() {
  const path=process.env.ORCA_PI_WEB_PROJECT
  if(!path)return ''
  if(!isAbsolute(path)||/[\r\n"]/.test(path))throw Error('PROJECT_INVALID')
  try {
    const dir=realpathSync(path)
    if(lstatSync(dir).isDirectory() && !/[\r\n"]/.test(dir))return dir
  } catch {}
  throw Error('PROJECT_INVALID')
}
export function projectID() {
  const canonical=projectPath()
  return canonical?createHash('sha256').update(canonical).digest('hex').slice(0,20):''
}
function chooseHome() {
  if(process.env.ORCA_PI_WEB_HOME)return process.env.ORCA_PI_WEB_HOME
  const id=projectID()
  return id?join(homedir(),'.orca-pi-web-projects',id):join(homedir(), '.orca-pi-web')
}
const configured=chooseHome()
if (!isAbsolute(configured)) throw Error('ORCA_PI_WEB_HOME requires an absolute path')
export const home = resolve(configured)
// Check the nearest existing ancestor before creating any missing component.
// A link/junction above a new data directory can otherwise hide a project path.
export function physicalPath(path) {
  let dir=resolve(path)
  const tail=[]
  while (!lstatSync(dir,{throwIfNoEntry:false})) {
    if (dirname(dir)===dir) throw Error('INVALID_DATA_ROOT')
    tail.unshift(basename(dir))
    dir=dirname(dir)
  }
  return join(realpathSync(dir),...tail)
}
export function assertSeparate(data,source,project='') {
  const actual=physicalPath(data)
  for(const base of [source,project].filter(Boolean)){
    const left=realpathSync(base)
    const fold=s=>process.platform==='darwin'?s.normalize('NFC').toLowerCase():s
    const rel=relative(fold(left),fold(actual))
    if (!rel || (!isAbsolute(rel)&&!/^\.\.(?:[\\/]|$)/.test(rel)))
      throw Error('DATA_INSIDE_PROJECT: choose a private folder outside the checkout and project')
  }
}
export const dir = join(home, 'runtime')
export const authRoot = join(home, 'auth')
export const connectorRoot = join(root, 'node_modules', 'mcp-gemini-app')
export const cli = join(connectorRoot, 'extensions', 'mcp', 'cli.js')
export const piCli = join(root, 'node_modules','@earendil-works','pi-coding-agent','dist','bundle','cli.js')
export function ensureHome() {
  for (const path of [home, dir, authRoot, join(home, 'agent'), join(home, 'agent','sessions')]) {
    mkdirSync(path, {recursive:true, mode:0o700})
    if (!lstatSync(path).isDirectory()) throw Error('Refusing redirected data directory')
  }
}
