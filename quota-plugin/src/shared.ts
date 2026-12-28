import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import process from 'node:process'
import { readCache } from './quota.ts'

type Environment = Record<string, string | undefined>

function absolute(value: unknown): value is string {
  return typeof value === 'string' && !value.includes('\0') && isAbsolute(value) &&
    (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(value) || /^\\\\[^\\]+\\[^\\]+/.test(value))
}

export function paths(settings: Record<string, unknown>) {
  const { nodePath, projectRoot, dataHome } = settings
  if (!absolute(nodePath) || !absolute(projectRoot) || !absolute(dataHome)) return null
  const home = resolve(dataHome)
  return {
    node: nodePath, home,
    collector: join(projectRoot, 'bridge', 'quota.mjs'),
    accounts: join(projectRoot, 'bridge', 'accounts.mjs'),
    cli: join(projectRoot, 'node_modules', 'mcp-gemini-app', 'extensions', 'mcp', 'cli.js'),
    pool: join(home, 'runtime', 'pool.json'),
    historyKey: 'history-' + createHash('sha256').update(home).digest('hex').slice(0, 24)
  }
}

export function childEnv(home: string, inherited: Environment): Environment {
  const result: Environment = {}
  const allowed = /^(?:SystemRoot|windir|ComSpec|PATH|PATHEXT|TEMP|TMP|TMPDIR|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|HOMEDRIVE|HOMEPATH|LANG|TZ|HTTP_PROXY|HTTPS_PROXY|NO_PROXY|ProgramFiles|ProgramData|USER|LOGNAME|XDG_RUNTIME_DIR|ORCA_PI_SWITCH_THRESHOLD)$/i
  for (const [key, value] of Object.entries(inherited)) if (allowed.test(key)) result[key] = value
  result.ORCA_PI_WEB_HOME = home
  return result
}

// Never forward an account fingerprint from the bridge to Orca's UI or plugin storage.
export function snapshotOf(input: unknown) {
  const snapshot = readCache(input)
  if (!snapshot) return null
  snapshot.account = snapshot.activeSlot ? '#' + snapshot.activeSlot : '--'
  for (const row of snapshot.pool ?? []) row.account = '#' + row.slot
  return snapshot
}

export async function cached(file: string) {
  try { return snapshotOf(JSON.parse(await readFile(file, 'utf8'))) }
  catch { return null }
}

// Resolve the desktop CLI explicitly. Never let a workspace-local executable shadow it.
export function desktopCli() {
  const name = process.platform === 'win32' ? 'orca.exe' : 'orca'
  const resources = (process as typeof process & { resourcesPath?: string }).resourcesPath
  const folders = [
    ...(resources ? [join(resources, 'bin')] : []),
    join(dirname(process.execPath), 'resources', 'bin'),
    join(dirname(process.execPath), '..', 'Resources', 'bin'),
    ...(process.env.PATH ?? '').split(delimiter)
      .filter(folder => /[\\/]resources[\\/]bin[\\/]?$/i.test(folder))
  ]
  return folders.filter(absolute).map(folder => join(folder, name)).find(file => existsSync(file))
}
