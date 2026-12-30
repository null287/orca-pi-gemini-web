import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setImmediate as settle } from 'node:timers/promises'
import { createWorker } from '../quota-plugin/src/worker.ts'
import { paths, childEnv } from '../quota-plugin/src/shared.ts'
import { readCache, status } from '../quota-plugin/src/quota.ts'

const root = resolve(import.meta.dirname, '../_scratch/demo project')
const settings = { projectRoot: root, nodePath: process.execPath, dataHome: join(root, 'data') }
const at = Date.UTC(2025, 0, 1)
function pool(activeSlot = 1, step = 0) {
  const updatedAt = new Date(at + step * 1000).toISOString()
  return { updatedAt, activeSlot, pool: Array.from({length: 6}, (_, i) => ({
    slot: i + 1, status: 'ready', plan: 'pro', account: '#' + (i + 1) + '-012345abcdef',
    current: { remaining: 60, used: 40 }, weekly: { remaining: 25, used: 75 },
    updatedAt, diagnostic: 'untrusted'
  })) }
}

async function fixture(t, overrides = {}) {
  const calls = [], events = [], bars = [], reads = []
  const handlers = new Map(), timers = new Map(), storage = new Map()
  const model = { settings, data: pool(), run: () => JSON.stringify(model.data), ...overrides }
  function register(key, fn) {
    handlers.set(key, fn)
    return { dispose: () => handlers.delete(key) }
  }
  const worker = createWorker({
    desktopCli: () => join(root, 'desktop-cli'),
    now: () => new Date(at),
    every: (fn, ms) => { timers.set(ms, fn); return () => timers.delete(ms) },
    shared: async file => { reads.push(file); return model.data },
    execute: async (file, args, opts) => {
      calls.push({ file, args, home: opts.env.ORCA_PI_WEB_HOME, signal: opts.signal })
      return model.run()
    }
  })
  const invoke = (key, input) => handlers.get(key)(input)
  t.after(() => worker.deactivate())
  await worker.default({
    panels: { handle: register, post: (name, value) => events.push([name, value]) },
    commands: { register },
    settings: {
      get: async () => ({ ...model.settings }),
      set: async (key, value) => { model.settings = { ...model.settings, [key]: value } },
      onDidChange: fn => register('change', fn)
    },
    storage: { get: async key => storage.get(key), set: async (key, value) => storage.set(key, value) },
    host: { call: async (name, item) => { assert.equal(name, 'statusBar.update'); bars.push(item) } },
    log: () => assert.fail('Unexpected host log')
  })
  await settle()
  return { model, invoke, calls, events, bars, reads, timers, storage, worker, handlers }
}

test('manifest defaults are inert and relative paths cannot start the bridge', async t => {
  const manifest = JSON.parse(await readFile(new URL('../quota-plugin/orca-plugin.json', import.meta.url)))
  assert.equal(manifest.id, 'pi-web-meter')
  const defaults = Object.fromEntries(manifest.contributes.settings.map(s => [s.key, s.default]))
  for (const key of Object.keys(settings)) {
    assert.equal(defaults[key], '')
    assert.equal(paths({ ...settings, [key]: 'relative' }), null)
  }
  const { invoke, timers, calls, reads } = await fixture(t, { settings: defaults })
  await invoke('quota.refresh')
  assert.equal(timers.size + calls.length + reads.length, 0)
  assert.deepEqual(childEnv(root, { orca_pi_web_home: 'old', NODE_OPTIONS: 'drop', API_KEY: 'drop', LANG: 'ok' }),
    { ORCA_PI_WEB_HOME: root, LANG: 'ok' })
})

test('worker invokes fixed scripts, redraws the bar and keeps only safe history', async t => {
  const { invoke, calls, reads, bars, model, events, storage, timers, worker, handlers } = await fixture(t)
  const collector = join(root, 'bridge', 'quota.mjs')
  const accounts = join(root, 'bridge', 'accounts.mjs')
  const cli = join(root, 'node_modules', 'mcp-gemini-app', 'extensions', 'mcp', 'cli.js')
  assert.equal(calls[0].file, settings.nodePath)
  assert.deepEqual(calls[0].args, [collector, '--collect', cli])
  assert.equal(bars.at(-1).id, 'pi-web-meter')
  assert.match(bars.at(-1).text, /━━━──.*#1.*60%.*25%/)
  assert.ok(bars.at(-1).tooltip.length <= 256)
  await invoke('quota.refresh', { force: true })
  assert.deepEqual(calls.at(-1).args, [collector, '--collect', cli, '--force'])
  model.data = pool(2, 1)
  let state = await invoke('quota.use', { target: 2 })
  assert.deepEqual(calls.at(-1).args, [accounts, 'use', '2'])
  assert.equal(state.snapshot.activeSlot, 2)
  assert.equal(state.history.length, 2)
  await invoke('quota.refresh', { slot: 2 })
  assert.deepEqual(calls.at(-1).args, [accounts, 'quota', '2'])
  model.data = pool(1, 2)
  await invoke('quota.use', { target: 'auto' })
  assert.deepEqual(calls.at(-1).args, [accounts, 'use', 'auto'])
  await invoke('pi-web-meter.openPanel')
  assert.deepEqual(calls.at(-1).args, ['plugin','open','local.pi-web-meter','--panel','quota-panel','--environment','local'])
  assert.ok(calls.every(c => c.home === settings.dataHome))
  assert.ok(reads.every(r => r === join(settings.dataHome, 'runtime', 'pool.json')))
  model.data = pool(5, 3)
  await timers.get(2000)()
  state = await invoke('quota.setOption', { key: 'displayMode', value: 'used' })
  assert.equal(state.snapshot.activeSlot, 5)
  assert.match(bars.at(-1).text, /已用 40%/)
  assert.doesNotMatch(JSON.stringify([events, bars, ...storage]), /012345abcdef|untrusted|demo project/)
  assert.equal(storage.size, 1)
  worker.deactivate()
  assert.equal(handlers.size + timers.size, 0)
})

test('bottom bar separates loading, refresh failure, sign-out and cached dual quotas', () => {
  const now = new Date(at)
  const loading = status(null, 'remaining', false, now, 'bar', true)
  assert.equal(loading.text, 'Gemini Web 加载中')
  assert.match(loading.tooltip, /正在加载/)

  const failed = status(null, 'remaining', true, now, 'bar', false)
  assert.equal(failed.text, 'Gemini Web 刷新失败')
  assert.match(failed.tooltip, /刷新失败/)

  const signedOutData = pool()
  signedOutData.pool = signedOutData.pool.map(row => ({
    ...row,
    status: 'signed-out',
    plan: '--',
    current: null,
    weekly: null
  }))
  const signedOut = readCache(signedOutData)
  assert.ok(signedOut)
  assert.equal(status(signedOut, 'remaining', false, now, 'bar').text, 'Gemini Web 未登录')

  const cachedData = pool(1)
  cachedData.pool[0].stale = true
  const cached = readCache(cachedData)
  assert.ok(cached)
  const cachedStatus = status(cached, 'remaining', false, now, 'bar')
  assert.match(cachedStatus.text, /缓存/)
  assert.match(cachedStatus.text, /60%/)
  assert.match(cachedStatus.text, /25%/)
})

test('bad requests cannot execute and failed or out-of-date results do not confirm a switch', async t => {
  const { invoke, model, calls } = await fixture(t, {data: pool(1, 5)})
  for (const [method, bad] of [['use', {target:'1'}], ['refresh',{slot:7}],
    ['refresh',{force:1}], ['setOption',{key:'nodePath',value:'bad'}]]) {
    await assert.rejects(invoke('quota.' + method, bad), { code: 'invalid_params' })
  }
  assert.equal(calls.length, 1)
  model.data = pool(2, 2)
  const switched = await invoke('quota.use', { target: 2 })
  assert.match(switched.message, /未确认/)
  assert.equal(switched.snapshot.activeSlot, 1)
  model.run = () => { throw Error('untrusted') }
  const result = await invoke('quota.refresh')
  assert.equal(result.failed, true)
  assert.equal(result.snapshot.activeSlot, 1)
  assert.match(result.message, /缓存/)
  assert.doesNotMatch(JSON.stringify(result), /untrusted/)
})

test('a directory change cancels in-flight work and prevents stale updates crossing profiles', async t => {
  const gate = Promise.withResolvers()
  const { model, invoke, calls, timers, storage } = await fixture(t, { run: () => gate.promise })
  await assert.rejects(invoke('quota.use', { target: 2 }), { code: 'conflict' })
  const queued = invoke('quota.refresh', { force: true })
  model.settings = { ...settings, dataHome: join(root, 'other') }
  model.data = pool(4, 2)
  model.run = () => JSON.stringify(model.data)
  await invoke('change')
  assert.ok(calls[0].signal.aborted)
  gate.resolve(JSON.stringify(pool(2, 3)))
  await queued
  await settle()
  assert.equal(calls.length, 2)
  assert.equal(invoke('quota.state').snapshot.activeSlot, 4)
  assert.equal(storage.size, 1)
  model.settings = { ...settings, nodePath: '' }
  await invoke('change')
  assert.equal(timers.size, 0)
  assert.deepEqual(invoke('quota.state').history, [])
  assert.equal(invoke('quota.state').snapshot, null)
})

test('first refresh can fail and recover in place without a prior pool', async t => {
  const gate = Promise.withResolvers()
  const {model, invoke, bars} = await fixture(t, {data:null, run:()=>gate.promise})
  assert.equal(bars[0].text, 'Gemini Web 加载中')
  gate.reject(Error('example failure'))
  await settle()
  assert.equal(bars.at(-1).text, 'Gemini Web 刷新失败')
  assert.equal(invoke('quota.state').refreshing,false)
  model.data = pool()
  model.run = () => JSON.stringify(model.data)
  await invoke('quota.refresh', {force:true})
  assert.match(bars.at(-1).text,/60%.*25%/)
  assert.doesNotMatch(bars.at(-1).text,/缓存|失败|加载/)
  assert.equal(invoke('quota.state').failed,false)
})

test('cached measurements are labelled at startup, missing ones are never drawn as zero', async t => {
  const gate = Promise.withResolvers()
  const {bars} = await fixture(t, {run:()=>gate.promise})
  assert.match(bars.at(-1).text,/缓存/)
  const data = pool()
  Object.assign(data.pool[0],{status:'unavailable',stale:true,current:null,weekly:null})
  gate.resolve(JSON.stringify(data))
  await settle()
  assert.equal(bars.at(-1).text,'Gemini Web 刷新失败')
})
