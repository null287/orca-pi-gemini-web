export type Mode = 'remaining' | 'used'
export type BarStyle = 'bar' | 'compact' | 'verbose'
export type SlotId = 1 | 2 | 3 | 4 | 5 | 6
export function isSlot(value: unknown): value is SlotId {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6
}
export type WindowQuota = { remaining: number; used: number; reset: string | null }
export const labels = {
  ready:'可用', 'signed-out':'未登录', terms:'未接受条款', unavailable:'不可用',
  cooldown:'冷却中', exhausted:'额度耗尽', unsupported:'订阅不支持'
}
export type Slot = {
  slot:SlotId; account:string; plan:string; status:keyof typeof labels
  current:WindowQuota|null; weekly:WindowQuota|null; updatedAt:string|null
  cooldownUntil:string|null; stale?:boolean
}
export type Snapshot = {
  activeSlot?: SlotId
  pool?: Slot[]
  account: string
  plan: string
  current: WindowQuota | null
  weekly: WindowQuota | null
  updatedAt: string
}

// Preserve the tier used by Pi, never arbitrary CLI text or account identifiers.
function planLabel(value: string) {
  const label = value.split(' (')[0].trim()
  return /^(?:(?:Google|Gemini) )?(?:AI )?(?:free|basic|plus|pro|ultra(?:\/neon)?)$/i
    .test(label) ? label : '--'
}

function validTime(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value))
}

function row(remaining: unknown, used: unknown, reset: unknown): WindowQuota | null {
  if (typeof remaining !== 'number' || typeof used !== 'number' ||
      remaining < 0 || used < 0 || remaining > 100 || used > 100 || Math.abs(remaining + used - 100) > 0.001 ||
      !Number.isFinite(remaining + used)) return null
  return { remaining, used, reset: validTime(reset) ? reset : null }
}

export function parseQuota(stdout: string, now: Date): Snapshot | null {
  let plan = '--'
  let current: WindowQuota | null = null, weekly: WindowQuota | null = null
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim().replace(/^•\s*/, '')
    if (/^Gemini Subscription:/i.test(line)) plan = planLabel(line.slice(20))
    const match = /^(Current usage|Weekly limit):\s*(\d+(?:\.\d+)?)%\s+remaining\s*\((\d+(?:\.\d+)?)%\s+used\)(?:\s*\(resets:\s*([^)]+)\))?$/i.exec(line)
    if (!match) continue
    const quota = row(Number(match[2]), Number(match[3]), match[4]?.trim())
    if (match[1].toLowerCase() === 'current usage') current = quota
    else weekly = quota
  }
  // Empty or unrecognized output must never overwrite a good snapshot.
  return current || weekly ? { account: '--', plan, current, weekly, updatedAt: now.toISOString() } : null
}

export function readCache(value: unknown): Snapshot | null {
  if (!value || typeof value !== 'object') return null
  const data = value as Partial<Snapshot>
  if (!validTime(data.updatedAt)) return null
  const restore = (w?: WindowQuota | null) => w ? row(w.remaining, w.used, w.reset) : null
  if (data.pool !== undefined) {
    const activeSlot=data.activeSlot
    if (!Array.isArray(data.pool)||![4,6].includes(data.pool.length)||
        !isSlot(activeSlot)||activeSlot>data.pool.length) return null
    const pool: Slot[]=[]
    for (const s of data.pool) {
      if (!s||s.slot!==pool.length+1||typeof s.status!=='string'||!Object.hasOwn(labels,s.status)) return null
      if (typeof s.account==='string' && /^#[1-6](?:-[a-f0-9]{12})?$/.test(s.account) &&
          !s.account.startsWith('#'+s.slot)) return null
      pool.push({
        slot:s.slot, status:s.status, current:restore(s.current), weekly:restore(s.weekly),
        account:typeof s.account==='string'&&/^#[1-6](?:-[a-f0-9]{12})?$/.test(s.account)?s.account:'#'+s.slot,
        plan:typeof s.plan==='string'&&/^(free|basic|plus|pro|ultra)$/.test(s.plan)?s.plan:'--',
        updatedAt:validTime(s.updatedAt)?s.updatedAt:null,
        cooldownUntil:validTime(s.cooldownUntil)?s.cooldownUntil:null,
        ...(s.stale===true?{stale:true}:{})
      })
    }
    if (pool.length===4) {
      for (const slot of [5,6] as const) pool.push({
        slot, account:'#'+slot, plan:'--', status:'signed-out',
        current:null, weekly:null, updatedAt:null, cooldownUntil:null
      })
    }
    const {account,plan,current,weekly}=pool[activeSlot-1]
    return {account,plan,current,weekly,activeSlot,pool,updatedAt:data.updatedAt}
  }
  const current = restore(data.current), weekly = restore(data.weekly)
  if (!current && !weekly) return null
  return {
    current, weekly, updatedAt: data.updatedAt,
    account: '--',
    plan: typeof data.plan === 'string' ? planLabel(data.plan) : '--'
  }
}

export function localTime(iso: string | null, now: Date) {
  if (!validTime(iso)) return '--'
  const date = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  const time = pad(date.getHours()) + ':' + pad(date.getMinutes())
  return date.toDateString() === now.toDateString() ? time :
    pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + time
}

export type HistoryEntry = {
  at: string
  activeSlot: SlotId | null
  currentRemaining: number | null
  weeklyRemaining: number | null
  readyCount: number | null
}

export function readyCount(snapshot: Snapshot) {
  return snapshot.pool?.filter(s => s.status === 'ready').length ?? null
}

// Legacy four-slot snapshots are padded with two signed-out placeholders.
export function capacity(snapshot: Snapshot) {
  return snapshot.pool?.some(r => r.slot > 4 && (r.status !== 'signed-out' || r.slot === snapshot.activeSlot)) ? 6 : 4
}

export function historyEntry(snapshot: Snapshot, now: Date): HistoryEntry {
  return {
    at: now.toISOString(), activeSlot: snapshot.activeSlot ?? null,
    currentRemaining: snapshot.current?.remaining ?? null,
    weeklyRemaining: snapshot.weekly?.remaining ?? null,
    readyCount: readyCount(snapshot)
  }
}

// Rebuild even persisted rows from the five allowed fields. Never spread an untrusted record.
export function readHistory(value: unknown): HistoryEntry[] {
  if (!Array.isArray(value)) return []
  const percent = (n: unknown) => n === null ||
    (typeof n === 'number' && n >= 0 && n <= 100)
  const history: HistoryEntry[] = []
  for (const item of value.slice(-30)) {
    if (!item || typeof item !== 'object') continue
    const { at, activeSlot, currentRemaining, weeklyRemaining, readyCount } = item
    if (!validTime(at) || !(activeSlot === null || isSlot(activeSlot)) ||
        !percent(currentRemaining) || !percent(weeklyRemaining) ||
        !(readyCount === null || readyCount === 0 || isSlot(readyCount))) continue
    history.push({ at, activeSlot, currentRemaining, weeklyRemaining, readyCount })
  }
  return history
}

export function appendHistory(history: HistoryEntry[], entry: HistoryEntry) {
  const prev = history.at(-1)
  if (prev && prev.activeSlot === entry.activeSlot &&
      prev.currentRemaining === entry.currentRemaining &&
      prev.weeklyRemaining === entry.weeklyRemaining &&
      Date.parse(entry.at) - Date.parse(prev.at) < 900000) return history
  return [...history.slice(-29), entry]
}

export function status(snapshot: Snapshot | null, mode: Mode, failed: boolean, now: Date,
                       barStyle: BarStyle = 'bar', refreshing = false, checkingCache = false) {
  const icon = 'gauge' as const
  const hint = '剩余@重置 · 点击打开额度面板'
  if (!snapshot) {
    if (failed) return {
      icon, text: 'Gemini Web 刷新失败',
      tone: 'warning' as const,
      tooltip: '额度刷新失败，暂无缓存\n' + hint
    }
    return {
      icon, text: refreshing ? 'Gemini Web 加载中' : 'Gemini Web …',
      tone: 'neutral' as const,
      tooltip: (refreshing ? '正在加载本机账号和双额度' : 'Gemini 网页端额度') + '\n' + hint
    }
  }
  const { activeSlot, pool, current, weekly, plan, updatedAt } = snapshot
  const active = pool?.find(r => r.slot === activeSlot)
  if (active && (active.status === 'signed-out' || active.status === 'terms')) {
    const login = active.status === 'signed-out' ? '当前账号未登录' : '当前账号尚未接受条款'
    return {
      icon,
      text: active.status === 'terms' ? 'Gemini Web 待确认条款' : 'Gemini Web 未登录',
      tone: 'warning' as const,
      tooltip: login + '\n登录并接受条款后刷新双额度\n' + hint
    }
  }
  if (!current && !weekly && (failed || active?.stale || active?.status === 'unavailable')) {
    return { icon, text: 'Gemini Web 刷新失败', tone: 'warning' as const, tooltip: '暂无可用读数，点击打开面板重试' }
  }
  const ready = readyCount(snapshot)
  const low = Math.min(current?.remaining ?? 100, weekly?.remaining ?? 100)
  const cached = checkingCache || failed || active?.stale
  const tone: 'warning' | 'danger' | 'neutral' = ready === 0 || low <= 10 ? 'danger'
    : cached || low <= 25 ? 'warning' : 'neutral'
  const pct = (w: WindowQuota | null) => w ? Number(w[mode].toFixed(2)) + '%' : '--'
  const slot = active ? '#' + activeSlot + ' ' : ''
  const used = mode === 'used' ? '已用 ' : ''
  const count = pool ? ' · ' + ready + '/' + capacity(snapshot) : ''
  const fill = current ? Math.round(current[mode] / 20) : 0
  const bar = current ? '━'.repeat(fill) + '─'.repeat(5 - fill) + ' ' : ''
  const text = barStyle === 'verbose'
    ? '✦ Gemini Web ' + used + slot + pct(current) + ' 5h · ' + pct(weekly) + ' 周' + count + (pool ? ' 可用' : '')
    : barStyle === 'compact'
      ? 'Web ' + slot + used + pct(current) + ' · ' + pct(weekly)
      : bar + 'Gemini Web ' + slot + used + pct(current) + ' 5h · ' + pct(weekly) + ' 周' + count

  const short = (w: WindowQuota | null) => w ? Math.round(w.remaining) + '%@' + localTime(w.reset, now) : '--'
  const detail = (w: WindowQuota | null) => w ?
    '剩余 ' + w.remaining + '% · 已用 ' + w.used + '% · 重置 ' + localTime(w.reset, now) : '--'
  const rows = pool?.slice(0, capacity(snapshot)).map(r =>
    (r === active ? '● ' : '') + '#' + r.slot + ' ' + labels[r.status] + (r.stale ? '缓存' : '') +
    (r.status === 'cooldown' && r.cooldownUntil ? '至' + localTime(r.cooldownUntil, now) : '') +
    ' 5h' + short(r.current) + ' 周' + short(r.weekly)) ??
    [plan, '5 小时  ' + detail(current), '周额度  ' + detail(weekly), '上次更新 ' + localTime(updatedAt, now)]
  // Reserve the footer first: Orca rejects the entire update above 256 UTF-16 units.
  const footer = (failed ? '\n刷新失败，显示缓存' : '') + '\n' + hint
  const tooltip = rows.join('\n').slice(0, 256 - footer.length) + footer
  return { icon, text: text + (cached ? '（缓存）' : ''), tone, tooltip }
}
