import {
  atom, Badge, Box, Button, Callout, Card, Code, EmptyState, Heading, KeyValue,
  plugin, Progress, read, RelativeTime, Row, Separator, set, Stack, Tab, Table, Tabs,
  Text, type PanelContext, type Tone
} from 'orca'
import { capacity, labels, localTime, readyCount, type Mode, type Slot, type SlotId, type WindowQuota } from './quota'
import type { Option, QuotaState, Target } from './protocol'

const current = atom<QuotaState | null>(null)
const error = atom('')
const tab = atom('pool')
let revision = 0

async function receive(request: Promise<QuotaState>) {
  const ticket = ++revision
  set(error, '')
  try {
    const result = await request
    if (ticket === revision) set(current, result)
  } catch {
    if (ticket === revision) set(error, '操作未完成，请稍后重试')
  }
}

export function setup(ctx: PanelContext) {
  ctx.subscriptions.push(plugin.on('quota.updated', state => {
    revision++
    set(error, '')
    set(current, state)
  }))
  void receive(plugin.request('quota.state'))
}

const refresh = (slot?: SlotId) => receive(plugin.request('quota.refresh',
  slot ? { slot, force: true } : { force: true }, { timeoutMs: 120000 }))
const use = (target: Target) => receive(plugin.request('quota.use', { target }, { timeoutMs: 15000 }))
const option = (key: Option['key'], value: string) => receive(plugin.request('quota.setOption', { key, value }))
const percentage = (value: number | null) => value === null ? '—' : Number(value.toFixed(2)) + '%'
const modeName = (mode: Mode) => mode === 'remaining' ? '剩余' : '已用'
const busy = (state: QuotaState) => state.refreshing || state.busySlot !== null

function meter(label: string, window: WindowQuota | null, mode: Mode, now: Date) {
  if (!window) return <Text muted size="sm">{label} · 暂无数据</Text>
  const value = window[mode]
  return (
    <Stack gap="xs">
      <Row justify="between" wrap>
        <Text size="sm" weight="medium">{label} {modeName(mode)} {percentage(value)}</Text>
        <Text size="xs" muted>{window.reset ? localTime(window.reset, now) + ' 重置' : '重置时间未知'}</Text>
      </Row>
      <Progress label={label + modeName(mode)} labelHidden value={value} />
    </Stack>
  )
}

function badge(row: Slot) {
  const tone: Tone = row.stale || row.status === 'cooldown' ? 'warning'
    : row.status === 'ready' ? 'success' : row.status === 'exhausted' ? 'danger' : 'neutral'
  return <Badge tone={tone}>{labels[row.status]}{row.stale ? ' · 缓存' : ''}</Badge>
}

function slotCard(row: Slot, state: QuotaState, now: Date) {
  const active = row.slot === state.snapshot?.activeSlot
  const loading = state.busySlot === row.slot
  const mode = state.settings.displayMode
  const login = 'node bridge/accounts.mjs login ' + row.slot + ' --accept-terms'
  return (
    <Card key={String(row.slot)}>
      <Stack gap="sm">
        <Row justify="between" wrap>
          <Text weight="semibold" tone={active ? 'accent' : 'neutral'}>
            #{row.slot}{row.plan === '--' ? '' : ' · ' + row.plan.toUpperCase()}{active ? ' · 当前' : ''}
          </Text>
          {badge(row)}
        </Row>
        {row.status === 'signed-out' ? (
          <Stack gap="xs">
            <Text muted size="xs">仅在同意 Gemini 服务条款后运行。请在项目根目录使用相同的数据目录。</Text>
            <Code>{login}</Code>
          </Stack>
        ) : (
          <Stack gap="sm">
            {meter('5 小时', row.current, mode, now)}
            {meter('周额度', row.weekly, mode, now)}
            {row.cooldownUntil && <Text size="xs" muted>冷却至 {localTime(row.cooldownUntil, now)}</Text>}
            <Row gap="xs" wrap>
              <Button key={'use-' + row.slot} size="sm" variant="outline"
                disabled={busy(state) || active || row.status !== 'ready'} onPress={() => use(row.slot)}>
                {active ? '当前账号' : loading && !state.refreshing ? '切换中' : '切到此号'}
              </Button>
              <Button key={'refresh-' + row.slot} size="sm" variant="ghost" icon="refresh"
                disabled={busy(state) || row.status === 'terms' || row.status === 'unavailable'}
                onPress={() => refresh(row.slot)}>
                {loading && state.refreshing ? '刷新中' : '刷新'}
              </Button>
            </Row>
          </Stack>
        )}
      </Stack>
    </Card>
  )
}

function poolPage(state: QuotaState, now: Date) {
  const snap = state.snapshot
  if (!snap) return (
    <EmptyState
      title={state.failed ? '刷新失败' : state.refreshing ? '正在加载额度数据' : '暂无额度数据'}
      description={state.failed ? '本机查询失败，暂无缓存可显示。请稍后重试。'
        : state.refreshing ? '正在读取本机账号池，请稍候。' : '点击立即刷新，读取本机账号池。'}
      icon="gauge"
    />
  )
  const active = snap.pool?.find(s => s.slot === snap.activeSlot)
  const others = snap.pool?.slice(0, capacity(snap)).filter(s => s.slot !== snap.activeSlot)
  const at = active ? active.updatedAt : snap.updatedAt
  const loadingActive = active ? state.busySlot === active.slot : false
  const activeLogin = active ? 'node bridge/accounts.mjs login ' + active.slot + ' --accept-terms' : ''
  return (
    <Stack gap="md">
      <Box border="accent" background="accent" padding="md" gap="sm" radius="md">
        <Row justify="between" wrap>
          <Heading level={2}>
            {active ? '当前账号 #' + active.slot + (active.plan === '--' ? '' : ' · ' + active.plan.toUpperCase()) : '当前额度'}
          </Heading>
          {active && badge(active)}
        </Row>
        {active?.status === 'signed-out' ? (
          <Stack gap="xs">
            <Text muted size="xs">仅在同意 Gemini 服务条款后运行。请在项目根目录使用相同的数据目录。</Text>
            <Code>{activeLogin}</Code>
          </Stack>
        ) : (
          <Stack gap="sm">
            {meter('5 小时', snap.current, state.settings.displayMode, now)}
            {meter('周额度', snap.weekly, state.settings.displayMode, now)}
            {active?.cooldownUntil && <Text size="xs" muted>冷却至 {localTime(active.cooldownUntil, now)}</Text>}
            <Row justify="between" align="center" wrap>
              {at ? <Row gap="xs"><Text muted size="xs">更新时间</Text>
                <RelativeTime at={Date.parse(at)} muted format="short" /></Row> : <Text muted size="xs">暂无更新时间</Text>}
              {active && (
                <Button key={'refresh-' + active.slot} size="sm" variant="ghost" icon="refresh"
                  disabled={busy(state) || active.status === 'terms' || active.status === 'unavailable'}
                  onPress={() => refresh(active.slot)}>
                  {loadingActive && state.refreshing ? '刷新中' : '刷新'}
                </Button>
              )}
            </Row>
          </Stack>
        )}
      </Box>
      {others?.map(row => slotCard(row, state, now))}
    </Stack>
  )
}

function historyPage(state: QuotaState, now: Date) {
  const styles = [['bar', '进度条'], ['compact', '紧凑'], ['verbose', '完整']] as const
  return (
    <Stack gap="md">
      {state.history.length ? (
        <Table label="本机额度记录" maxHeight="md"
          columns={[
            { key: 'at', label: '时间' }, { key: 'slot', label: '槽位' },
            { key: 'current', label: '5h 剩余', align: 'end' },
            { key: 'weekly', label: '周剩余', align: 'end' },
            { key: 'ready', label: '可用', align: 'end' }
          ]}
          rows={state.history.slice().reverse().map((row, i) => ({
            key: row.at + '-' + i,
            cells: {
              at: localTime(row.at, now), slot: row.activeSlot ? '#' + row.activeSlot : '—',
              current: percentage(row.currentRemaining), weekly: percentage(row.weeklyRemaining),
              ready: row.readyCount === null ? '—' : String(row.readyCount)
            }
          }))} />
      ) : <EmptyState title="还没有记录" description="首次刷新成功后会在本机开始记录。" />}
      <Text muted size="xs">切换账号或剩余额度变化时记录一次。其余时间每隔至少 15 分钟采样，保留最近 30 条。</Text>
      <Separator />
      <Heading level={3}>底栏样式</Heading>
      <Row gap="xs" wrap>
        {styles.map(([value, label]) => (
          <Button key={value} size="sm" variant={state.settings.barStyle === value ? 'solid' : 'outline'}
            disabled={state.settings.barStyle === value} onPress={() => option('barStyle', value)}>{label}</Button>
        ))}
      </Row>
      <KeyValue items={[
        { label: '自动刷新', value: '每 ' + state.settings.pollIntervalMinutes + ' 分钟' },
        { label: '显示比例', value: modeName(state.settings.displayMode) }
      ]} />
      <Text size="xs" muted>可在插件设置中调整刷新间隔。记录始终显示剩余比例。</Text>
    </Stack>
  )
}

export default function Panel() {
  const state = read(current)
  const issue = read(error)
  if (!state) return issue ? <EmptyState title={issue}>
    <Button onPress={() => receive(plugin.request('quota.state'))}>重试</Button>
  </EmptyState> : <Text muted>正在读取额度…</Text>
  const snap = state.snapshot
  const remaining = state.settings.displayMode === 'remaining'
  const now = new Date()
  return (
    <Stack gap="md">
      <Row justify="between" wrap>
        <Heading>Gemini Web</Heading>
        {snap?.pool && <Badge tone="accent">#{snap.activeSlot} · {readyCount(snap)}/{capacity(snap)} 可用</Badge>}
      </Row>
      <Row gap="xs" wrap>
        <Button size="sm" icon="refresh" onPress={() => refresh()} disabled={busy(state)}>
          {state.refreshing && !state.busySlot ? '刷新中' : '立即刷新'}
        </Button>
        <Button size="sm" variant="outline" onPress={() => use('auto')}
          disabled={busy(state) || !snap?.pool || readyCount(snap) === 0}>
          {state.busySlot === 'auto' ? '选号中' : '自动选号'}
        </Button>
        <Button size="sm" variant="ghost" onPress={() => option('displayMode', remaining ? 'used' : 'remaining')}>
          {remaining ? '显示已用' : '显示剩余'}
        </Button>
      </Row>
      {(issue || state.message) && <Callout tone={issue || state.failed || state.message.includes('缓存') ||
        state.message.includes('未确认') ? 'warning' : 'neutral'}>{issue || state.message}</Callout>}
      <Tabs label="额度详情" value={read(tab)} onChange={value => set(tab, value)}>
        <Tab label="账号池" value="pool">{poolPage(state, now)}</Tab>
        <Tab label="近期记录" value="history">{historyPage(state, now)}</Tab>
      </Tabs>
    </Stack>
  )
}
