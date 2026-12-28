import type { BarStyle, HistoryEntry, Mode, SlotId, Snapshot } from './quota.ts'

export type Target = 'auto' | SlotId
export type Refresh = { slot?: SlotId; force?: boolean }
export type Option = { key: 'displayMode' | 'barStyle'; value: string }
export type QuotaState = {
  snapshot: Snapshot | null
  history: HistoryEntry[]
  settings: { displayMode: Mode; barStyle: BarStyle; pollIntervalMinutes: number }
  failed: boolean
  refreshing: boolean
  busySlot: Target | null
  message: string
}

declare module 'orca' {
  interface PluginRequests {
    'quota.state': { output: QuotaState }
    'quota.refresh': { input: Refresh | undefined; output: QuotaState }
    'quota.use': { input: { target: Target }; output: QuotaState }
    'quota.setOption': { input: Option; output: QuotaState }
  }
  interface PluginPanelEvents {
    'quota.updated': QuotaState
  }
}
