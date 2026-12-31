import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {pathToFileURL} from 'node:url'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {realpathSync} from 'node:fs'

const testDir = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(testDir, '..')
const patchScript = join(projectRoot, 'native', 'patch.mjs')
const sourceRoot = realpathSync(projectRoot)

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'node:child_process') {
      return {url: 'memory://child_process', shortCircuit: true}
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === 'memory://child_process') {
      return {
        format: 'module',
        source: 'export const execFileSync = (file, args, options) => globalThis.__nativePatchGit(file, args, options)',
        shortCircuit: true
      }
    }
    return nextLoad(url, context)
  }
})

async function runPatch(action, {head, dirty = ''} = {}) {
  const calls = []
  let output = []
  globalThis.__nativePatchGit = (_file, args) => {
    calls.push(args)
    const gitArgs = args.slice(1)
    if (gitArgs[0] === 'rev-parse' && gitArgs[1] === 'HEAD') return head
    if (gitArgs[0] === 'rev-parse' && gitArgs[1] === '--show-toplevel') return sourceRoot
    if (gitArgs[0] === 'status') return dirty
    if (gitArgs[0] === 'apply') return ''
    throw new Error(`Unexpected git call: ${gitArgs.join(' ')}`)
  }

  const originalArgv = process.argv
  const originalLog = console.log
  process.argv = [process.execPath, patchScript, action, sourceRoot]
  console.log = (...values) => output.push(values.join(' '))

  try {
    await import(`${pathToFileURL(patchScript).href}?case=${Date.now()}-${Math.random()}`)
  } finally {
    process.argv = originalArgv
    console.log = originalLog
    delete globalThis.__nativePatchGit
  }

  return {calls, output}
}

async function expectRunError(action, options) {
  const calls = []
  let output = []
  globalThis.__nativePatchGit = (_file, args) => {
    calls.push(args)
    const gitArgs = args.slice(1)
    if (gitArgs[0] === 'rev-parse' && gitArgs[1] === 'HEAD') return options.head
    if (gitArgs[0] === 'rev-parse' && gitArgs[1] === '--show-toplevel') return sourceRoot
    if (gitArgs[0] === 'status') return options.dirty ?? ''
    throw new Error(`Unexpected git call: ${gitArgs.join(' ')}`)
  }

  const originalArgv = process.argv
  const originalLog = console.log
  process.argv = [process.execPath, patchScript, action, sourceRoot]
  console.log = (...values) => output.push(values.join(' '))

  let error
  try {
    await import(`${pathToFileURL(patchScript).href}?error=${Date.now()}-${Math.random()}`)
  } catch (caught) {
    error = caught
  } finally {
    process.argv = originalArgv
    console.log = originalLog
    delete globalThis.__nativePatchGit
  }

  return {error, calls, output}
}

test('selects and applies the 1.4.324 patch', async () => {
  const {calls, output} = await runPatch('apply', {
    head: 'd785a30f152398afcc3be6f59f7c3c41b3a38d4c'
  })

  assert.equal(output[0], 'OK 1.4.324 apply')
  assert.deepEqual(calls.at(-2).slice(-2), ['--check', join(projectRoot, 'native', 'orca-1.4.324.patch')])
  assert.equal(calls.at(-1).at(-1), join(projectRoot, 'native', 'orca-1.4.324.patch'))
})

test('check selects 1.4.327 and never performs an apply write', async () => {
  const {calls, output} = await runPatch('check', {
    head: '34283ef696c52425cdcc9b72a966585890ca8aef'
  })

  assert.equal(output[0], 'OK 1.4.327 check')
  assert.equal(calls.filter((args) => args.includes('apply') && !args.includes('--check')).length, 0)
  assert.ok(calls.some((args) => args.includes('--check') &&
    args.at(-1) === join(projectRoot, 'native', 'orca-1.4.327.patch')))
})

test('reverse selects and restores the 1.4.327 patch', async () => {
  const {calls, output} = await runPatch('reverse', {
    head: '34283ef696c52425cdcc9b72a966585890ca8aef'
  })

  assert.equal(output[0], 'OK 1.4.327 reverse')
  const applyCalls = calls.filter((args) => args[1] === 'apply')
  assert.equal(applyCalls.length, 2)
  assert.ok(applyCalls.every((args) =>
    args.includes('--reverse') &&
    args.at(-1) === join(projectRoot, 'native', 'orca-1.4.327.patch')))
})

test('rejects an unknown commit', async () => {
  const {error, calls, output} = await expectRunError('check', {
    head: '0000000000000000000000000000000000000000'
  })

  assert.match(error.message, /supported Orca source checkout/)
  assert.equal(calls.some((args) => args[1] === 'apply'), false)
  assert.equal(output.length, 0)
})

test('rejects a dirty source checkout', async () => {
  const {error, calls, output} = await expectRunError('apply', {
    head: 'd785a30f152398afcc3be6f59f7c3c41b3a38d4c',
    dirty: ' M src/main/ipc/rate-limits.ts'
  })

  assert.match(error.message, /clean source checkout/)
  assert.equal(calls.some((args) => args[1] === 'apply'), false)
  assert.equal(output.length, 0)
})

test('1.4.329 selects the shared IPC registry patch for check, apply and reverse', async () => {
  const patch = join(projectRoot, 'native', 'orca-1.4.329.patch')
  for (const action of ['check', 'apply', 'reverse']) {
    const {calls,output} = await runPatch(action, {head:'5295be1d143c49f3fa2756b27820b05b69a9fdff'})
    assert.equal(output[0], 'OK 1.4.329 ' + action)
    const invocations = calls.filter(args=>args[1]==='apply')
    assert.equal(invocations.length, action==='check' ? 1 : 2)
    assert.equal(invocations[0].includes('--check'),true)
    if (action!=='check') assert.equal(invocations[1].includes('--check'),false)
    for (const args of invocations) {
      assert.equal(args.at(-1),patch)
      assert.equal(args.includes('--reverse'),action==='reverse')
    }
  }
})
