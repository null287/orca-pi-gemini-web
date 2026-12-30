import { execFile } from 'node:child_process'
import { env } from 'node:process'
import type { Disposable, JsonValue, OrcaWorkerApi } from 'orca/worker'
import { cached, childEnv, desktopCli, paths, snapshotOf } from './shared.ts'
import { appendHistory, historyEntry, isSlot, readHistory, status,
  type HistoryEntry, type Snapshot } from './quota.ts'
import type { Option, QuotaState, Refresh, Target } from './protocol.ts'

const id = 'pi-web-meter'
type Settings = Record<string, JsonValue>
type Environment = Record<string, string | undefined>
type Execute = (file: string, args: string[], options: {
  windowsHide: true; timeout: number; signal: AbortSignal; env?: Environment; encoding?: 'utf8'
}) => Promise<string>
type Dependencies = {
  desktopCli: typeof desktopCli
  shared: typeof cached
  execute: Execute
  now: () => Date
  every: (callback: () => Promise<string>, ms: number) => () => void
}

const runtime: Dependencies = {
  desktopCli,
  shared: cached,
  execute(file, args, options) {
    return new Promise((resolve, reject) => {
      execFile(file, args, { ...options, encoding: 'utf8' }, (error, stdout) => {
        if (error) reject(new Error('操作未完成'))
        else resolve(stdout)
      })
    })
  },
  now: () => new Date(),
  every(callback, ms) {
    const timer = setInterval(callback, ms)
    return () => clearInterval(timer)
  }
}

function options(settings: Settings): QuotaState['settings'] {
  const { displayMode, barStyle, pollIntervalMinutes: minutes } = settings
  return {
    displayMode: displayMode === 'used' ? 'used' : 'remaining',
    barStyle: barStyle === 'compact' || barStyle === 'verbose' ? barStyle : 'bar',
    pollIntervalMinutes: typeof minutes === 'number' && Number.isInteger(minutes) &&
      minutes >= 1 && minutes <= 60 ? minutes : 5
  }
}

function invalid(): never {
  throw Object.assign(new Error('参数无效'), { code: 'invalid_params' })
}

function validOption(input: Option) {
  if (input?.key === 'barStyle') return ['bar', 'compact', 'verbose'].includes(input.value)
  return input?.key === 'displayMode' && ['remaining', 'used'].includes(input.value)
}

export function createWorker(deps: Dependencies) {
  const controller = new AbortController()
  const { signal } = controller
  const subscriptions: Disposable[] = []
  let cancelTimer: (() => void) | undefined
  let stopWatching: (() => void) | undefined
  let settings: Settings = {}
  let snapshot: Snapshot | null = null
  let config: ReturnType<typeof paths> = null
  let operation = new AbortController()
  let history: HistoryEntry[] = []
  let failed = false
  let refreshing = false
  let busySlot: Target | null = null
  let message = ''
  let generation = 0
  let pending: Promise<string> | undefined
  let forced = false

  async function start(orca: OrcaWorkerApi) {
    function state(): QuotaState {
      return { snapshot, history, settings: options(settings), failed, refreshing, busySlot, message }
    }

    function broadcast() {
      if (!signal.aborted) orca.panels.post('quota.updated', state())
    }

    async function paint(checkingCache = false) {
      const { displayMode, barStyle } = options(settings)
      const item = status(snapshot, displayMode, failed, deps.now(), barStyle, refreshing, checkingCache)
      if (!signal.aborted) await orca.host.call('statusBar.update', { id, ...item })
        .catch(() => orca.log('状态栏更新失败'))
      return item.text
    }

    async function accept(next: Snapshot) {
      snapshot = next
      failed = false
      const updated = appendHistory(history, historyEntry(next, deps.now()))
      if (config && updated !== history) {
        history = updated
        await orca.storage.set(config.historyKey, history).catch(() => orca.log('额度记录保存失败'))
      }
    }

    async function collect(force: boolean, slot?: Target, switching = false) {
      if (!config) return null
      const { node, home, accounts, collector, cli, pool } = config
      const options = { windowsHide: true as const, env: childEnv(home, env), signal: operation.signal }
      if (slot !== undefined) {
        await deps.execute(node, [accounts, switching ? 'use' : 'quota', String(slot)],
          { ...options, timeout: switching ? 10000 : 55000 })
        if (options.signal.aborted) return null
        // A slot refresh prints one row only. Read the atomically replaced pool for reselection.
        const next = snapshotOf(await deps.shared(pool))
        return next?.pool ? next : null
      }
      const args = [collector, '--collect', cli, ...(force ? ['--force'] : [])]
      const output = await deps.execute(node, args, { ...options, timeout: 150000 })
      return snapshotOf(JSON.parse(output))
    }

    async function update(force: boolean, slot?: Target, switching = false) {
      const request = operation
      if (!config) return '请先配置插件路径'
      refreshing = !switching
      busySlot = slot ?? null
      message = ''
      if (!snapshot && refreshing) {
        failed = false
        broadcast()
        await paint()
        if (request.signal.aborted) return '刷新已取消'
      } else broadcast()
      const result = await collect(force, slot, switching).catch(() => null)
      if (request.signal.aborted) return '刷新已取消'
      // A stale file after a slot command cannot confirm the requested operation.
      const next = result && snapshot && Date.parse(result.updatedAt) < Date.parse(snapshot.updatedAt)
        ? null : result
      if (next) {
        await accept(next)
        if (request.signal.aborted) return '刷新已取消'
        if (switching) {
          const active = next.pool?.find(s => s.slot === next.activeSlot)
          message = isSlot(slot) && next.activeSlot !== slot ? '切换未确认，请刷新检查账号状态'
            : active?.status === 'ready' ? '当前使用 #' + next.activeSlot : '暂无可用账号'
        } else if (isSlot(slot) && next.pool?.[slot - 1]?.stale) {
          message = '#' + slot + ' 刷新失败，显示缓存'
        } else if (next.pool?.some(s => s.stale)) {
          message = '部分额度来自缓存'
        }
      } else if (switching) {
        message = '切换未确认，请刷新检查账号状态'
      } else {
        failed = true
        message = snapshot ? '刷新失败，显示缓存' : '额度刷新失败'
      }
      const text = await paint()
      if (request.signal.aborted) return '刷新已取消'
      return message || '已刷新 ' + text
    }

    function refresh(force = false, slot?: Target, switching = false): Promise<string> {
      if (signal.aborted) return Promise.resolve('刷新已取消')
      if (pending) {
        // Polls and equivalent clicks share work. A forced action must not be lost to a cache hit.
        if (slot !== undefined) throw Object.assign(new Error('正在更新，请稍后重试'), { code: 'conflict' })
        if (force && !forced) {
          const request = operation
          return pending.then(() => request.signal.aborted ? '刷新已取消' : refresh(true))
        }
        return pending
      }
      forced = force && slot === undefined
      const request = operation
      pending = update(force, slot, switching).finally(() => {
        if (request.signal.aborted) return
        refreshing = false
        busySlot = null
        pending = undefined
        broadcast()
      })
      return pending
    }

    async function openPanel() {
      try {
        const cli = deps.desktopCli()
        if (!cli || !config) return fallback()
        await deps.execute(cli, ['plugin', 'open', 'local.' + id, '--panel', 'quota-panel', '--environment', 'local'],
          { timeout: 8000, windowsHide: true, signal, env: childEnv(config.home, env) })
        return '已打开额度面板'
      } catch { return fallback() }
    }

    function fallback() {
      return signal.aborted ? '打开已取消' : '请从 Orca 侧栏打开 Gemini Web 额度面板'
    }

    function schedule() {
      cancelTimer?.()
      if (config) cancelTimer = deps.every(() => refresh(), options(settings).pollIntervalMinutes * 60000)
    }

    async function watch() {
      if (!config || pending || signal.aborted) return ''
      const request = operation
      const next = snapshotOf(await deps.shared(config.pool).catch(() => null))
      if (!next?.pool || request.signal.aborted || pending ||
          (snapshot && Date.parse(next.updatedAt) <= Date.parse(snapshot.updatedAt))) return ''
      message = ''
      await accept(next)
      if (request.signal.aborted) return ''
      const text = await paint()
      broadcast()
      return text
    }

    async function configure(initial = false) {
      const revision = ++generation
      const next = await orca.settings.get()
      if (signal.aborted || revision !== generation) return
      const previous = settings
      settings = next
      if (initial || ['nodePath', 'projectRoot', 'dataHome'].some(key => previous[key] !== next[key])) {
        operation.abort()
        operation = new AbortController()
        const request = operation
        cancelTimer?.()
        stopWatching?.()
        pending = undefined
        busySlot = null
        failed = refreshing = false
        snapshot = null
        history = []
        config = paths(next)
        refreshing = !!config
        message = config ? '正在加载额度' : '请在插件设置中填写三个绝对路径'
        broadcast()
        if (config) {
          await paint()
          if (request.signal.aborted) return
          const [saved, past] = await Promise.all([
            deps.shared(config.pool).catch(() => null),
            orca.storage.get(config.historyKey).catch(() => null)
          ])
          if (request.signal.aborted) return
          snapshot = snapshotOf(saved)
          history = readHistory(past)
          message = snapshot ? '正在检查缓存' : '正在加载额度'
          broadcast()
          schedule()
          stopWatching = deps.every(watch, 2000)
        }
        await paint(!!snapshot)
        if (!request.signal.aborted && config) void refresh()
      } else {
        if (previous.pollIntervalMinutes !== next.pollIntervalMinutes) schedule()
        await paint()
      }
      broadcast()
    }

    subscriptions.push(
      orca.commands.register(id + '.refresh', () => refresh(true)),
      orca.commands.register(id + '.openPanel', openPanel),
      orca.settings.onDidChange(() => configure().catch(() => orca.log('额度设置更新失败'))),
      orca.panels.handle('quota.state', state),
      orca.panels.handle('quota.refresh', async (input: Refresh = {}) => {
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input).some(k => k !== 'slot' && k !== 'force') ||
            (input.slot !== undefined && !isSlot(input.slot)) ||
            (input.force !== undefined && typeof input.force !== 'boolean')) invalid()
        await refresh(input.force ?? true, input.slot)
        return state()
      }),
      orca.panels.handle('quota.use', async input => {
        if (input?.target !== 'auto' && !isSlot(input?.target)) invalid()
        await refresh(false, input.target, true)
        return state()
      }),
      orca.panels.handle('quota.setOption', async input => {
        if (!validOption(input)) invalid()
        await orca.settings.set(input.key, input.value)
        await configure()
        return state()
      })
    )
    await configure(true)
  }

  function stop() {
    controller.abort()
    operation.abort()
    stopWatching?.()
    cancelTimer?.()
    for (const subscription of subscriptions.splice(0)) subscription.dispose()
  }

  return { default: start, deactivate: stop }
}

let active: ReturnType<typeof createWorker> | undefined

export default function activate(orca: OrcaWorkerApi) {
  deactivate()
  active = createWorker(runtime)
  return active.default(orca)
}

export function deactivate() {
  active?.deactivate()
  active = undefined
}
