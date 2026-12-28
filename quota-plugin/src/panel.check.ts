import { defineCheck } from 'orca/testing'
import { historyEntry, readCache } from './quota'

const at = '2026-12-25T12:00:00.000Z'
const snapshot = readCache({
  updatedAt: at, activeSlot: 1,
  pool: ['ready', 'ready', 'cooldown', 'signed-out'].map((status, i) => ({
    slot: i + 1, status, plan: i === 3 ? '--' : 'pro',
    current: i === 3 ? null : { remaining: 100 - 40 * i, used: 40 * i, reset: '2026-12-25T16:00:00Z' },
    weekly: i === 3 ? null : { remaining: 77 - 10 * i, used: 23 + 10 * i, reset: '2026-12-31T13:00:00Z' },
    cooldownUntil: i === 2 ? '2026-12-25T12:30:00Z' : null,
    updatedAt: i === 3 ? null : at
  }))
})
if (!snapshot) throw new Error('示例账号池无效')

// Do not start timers or a live collector on the check host.
const settings = { nodePath: '', projectRoot: '', dataHome: '' }
export default defineCheck({
  empty: { settings },
  activePool: {
    settings,
    requests: {
      'quota.state': () => ({
        snapshot, history: [historyEntry(snapshot, new Date(at))],
        settings: { displayMode: 'remaining', barStyle: 'bar', pollIntervalMinutes: 5 },
        failed: false, refreshing: false, busySlot: null, message: ''
      })
    }
  }
})
