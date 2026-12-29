import {join, relative, isAbsolute} from 'node:path'
import {readFileSync, lstatSync, realpathSync, existsSync} from 'node:fs'
import {homedir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {home, root, piCli, ensureHome, physicalPath} from '../lib/paths.mjs'

const agent = join(home,'agent')
const sessions = join(agent,'sessions')
function inside(base, value) {
  const rel = relative(realpathSync(base),physicalPath(value))
  return !isAbsolute(rel) && !/^\.\.(?:[\\/]|$)/.test(rel)
}
function validateSession(value, directory) {
  const f = lstatSync(value)
  if (!value.endsWith('.jsonl') || !f.isFile() || f.nlink !== 1 ||
      !inside(directory,value)) throw Error('Expected a local Pi Web session')
  const first = JSON.parse(readFileSync(value,'utf8').split('\n',1)[0])
  if (first.type !== 'session' || !isAbsolute(first.cwd) || relative(realpathSync(first.cwd),realpathSync(process.cwd())))
    throw Error('Reopen the session in its original workspace')
}
export function launchArgs(args) {
  const interactive = args[0]==='--terminal'
  if (interactive) args=args.slice(1)
  if (args.length === 1 && ['-v','--version'].includes(args[0])) return ['--version']
  const flags = new Map(), forward = []
  const owned = ['--mode','--provider','--model','--thinking','--session','--fork','--session-dir']
  const paired = ['--extension','-e','--skill','--append-system-prompt','--system-prompt','--name','--tools','-t','--exclude-tools','--session-id']
  const single = ['--no-mcp','--no-tools','--no-session','--no-extensions','--no-skills','--no-approve','--no-context-files','--no-prompt-templates','--no-themes','--offline','--list-models','--help']
  for (let i=0; i<args.length; i++) {
    const key = args[i] === '-m' ? '--model' : args[i]
    if (interactive && !['--model','--thinking','--no-tools','--no-session','--help','--list-models'].includes(key))
      throw Error('Chat only accepts model, thinking, no-tools and no-session options')
    if (single.includes(key)) { forward.push(key); continue }
    if (!owned.includes(key) && !paired.includes(key)) throw Error('Unsupported Pi option')
    const value = args[++i]
    if (!value || value.startsWith('--')) throw Error('Missing option value')
    if (paired.includes(key)) { forward.push(key,value); continue }
    if (flags.has(key)) throw Error('Duplicate Pi option')
    flags.set(key,value)
    if (['--session','--fork','--session-dir'].includes(key)) forward.push(key,value)
  }
  const directory = flags.get('--session-dir') ?? sessions
  if (flags.has('--session-dir') && (!isAbsolute(directory) || !inside(sessions,directory) ||
      (existsSync(directory) && !lstatSync(directory).isDirectory())))
    throw Error('Expected a directory inside Pi Web session storage')
  for (const key of ['--session','--fork']) if (flags.has(key)) validateSession(flags.get(key),directory)
  if (!interactive && flags.get('--mode')!=='rpc' && !forward.includes('--list-models') && !forward.includes('--help'))
    throw Error('Start via Orca Pi RPC')
  if ((flags.get('--provider') || 'gemini-web') !== 'gemini-web') throw Error('Use gemini-web')
  const model = (flags.get('--model') || (interactive?'gemini-auto':'gemini-neon')).replace(/^gemini-web\//,'')
  const match = /^(gemini-(?:neon|helium|auto))(?::(low|high|off))?$/.exec(model)
  if (!match) throw Error('Unknown web model')
  const level = match[1]==='gemini-auto' ? 'off' : flags.get('--thinking') || match[2] || 'high'
  if (!['low','high','off'].includes(level)) throw Error('Unsupported thinking level')
  const argv = ['--provider','gemini-web','--model',match[1],'--thinking',level,
    '--offline','--no-approve','--no-extensions','--no-mcp','--no-skills','--no-context-files',
    '--no-prompt-templates','--no-themes','--extension',join(root,'bridge','index.mjs')]
  if (flags.has('--mode')) argv.push('--mode','rpc')
  if(interactive && !process.env.ORCA_PI_WEB_CHAT_DIR && !forward.includes('--no-tools')) forward.push('--no-tools')
  if (!forward.includes('--no-tools') && !forward.includes('--tools') && !forward.includes('-t'))
    argv.push('--tools', process.platform==='win32' ? '+powershell,+grep,+find,+ls' : '+grep,+find,+ls')
  // Orca maintains these extensions in the default Pi home. The web provider
  // uses a separate agent directory, so include only the named integrations.
  if (!interactive && !forward.includes('--no-extensions')) {
    for (const file of ['orca-agent-status.ts','orca-prefill.ts','orca-titlebar-spinner.ts']) {
      const path = join(homedir(),'.pi','agent','extensions',file)
      if (existsSync(path) && lstatSync(path).isFile() && !forward.includes(path)) argv.push('--extension',path)
    }
  }
  return [...argv,...forward]
}
export function prepareEnv(env) {
  for (const key of Object.keys(env)) {
    if (!/^ORCA_/i.test(key) && !/^(SystemRoot|windir|ComSpec|PATH|PATHEXT|TEMP|TMP|TMPDIR|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|HOMEDRIVE|HOMEPATH|LANG|TZ|HTTP_PROXY|HTTPS_PROXY|NO_PROXY|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|ProgramFiles|ProgramFiles\(x86\)|ProgramData|SHELL|TERM|USER|LOGNAME)$/i.test(key))
      delete env[key]
  }
  Object.assign(env,{PI_CODING_AGENT_DIR:agent,PI_OFFLINE:'1',PI_SKIP_VERSION_CHECK:'1',PI_NO_TELEMETRY:'1',ORCA_PI_WEB_HOME:home})
}
if (import.meta.main) {
  if (!existsSync(piCli)) throw Error('Run npm ci --ignore-scripts first')
  ensureHome()
  const args=process.argv.slice(2)
  if (args[0]==='--terminal' && !args.some(x=>['--version','--help','--list-models','-v'].includes(x))) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Open Chat in an interactive terminal')
    const project=process.env.ORCA_PI_WEB_CHAT_DIR
    if (project) {
      if (!isAbsolute(project)) throw Error('Expected absolute project path')
      process.chdir(project)
    }
    console.log('Pi · Gemini Web   |   工作目录 / Working directory:', process.cwd())
  }
  process.argv = [process.execPath,piCli,...launchArgs(args)]
  prepareEnv(process.env)
  await import(pathToFileURL(piCli).href)
}
