import { homedir } from 'node:os'
import { dirname, join, isAbsolute, resolve } from 'node:path'
import { mkdirSync, lstatSync } from 'node:fs'
export const root = dirname(import.meta.dirname)
const configured = process.env.ORCA_PI_WEB_HOME || join(homedir(), '.orca-pi-web')
if (!isAbsolute(configured)) throw Error('ORCA_PI_WEB_HOME requires an absolute path')
export const home = resolve(configured)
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
