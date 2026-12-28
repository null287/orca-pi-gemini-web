import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import scenarios from './panel.check.ts'
import type { QuotaState } from './protocol'
import { readCache } from './quota'

function seed(): QuotaState {
  return scenarios.activePool.requests['quota.state']()
}

async function fixture(initial = seed()) {
  let state = initial
  const actions: unknown[] = []
  const host = mockHost({
    requests: {
      'quota.state': () => state,
      'quota.refresh': input => {
        actions.push(input)
        return state
      },
      'quota.use': input => {
        actions.push(input)
        state = { ...state, snapshot: readCache({ ...state.snapshot, activeSlot: input.target === 'auto' ? 1 : input.target }) }
        return state
      },
      'quota.setOption': input => {
        actions.push(input)
        state = { ...state, settings: { ...state.settings, [input.key]: input.value } }
        return state
      }
    }
  })
  const view = await mount(panel, { host })
  async function finish() {
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
    await view.unmount()
  }
  return { view, actions, finish }
}

test('empty pool refreshes, receives a worker update and disables competing actions', async () => {
  const { view, actions, finish } = await fixture({ ...seed(), snapshot: null, history: [] })
  assert.ok(view.find({ label: '暂无额度数据' }))
  assert.ok(view.find({ text: '自动选号' })?.disabled)
  await view.press({ text: '立即刷新' })
  assert.deepEqual(actions, [{ force: true }])
  await view.post('quota.updated', { ...seed(), refreshing: true, busySlot: 2 })
  assert.ok(view.find({ testId: 'refresh-2' })?.disabled)
  assert.ok(view.find({ text: '立即刷新' })?.disabled)
  assert.equal(view.findAll({ type: 'Card' }).length, 3)
  await view.post('quota.updated', { ...seed(), failed: true, message: '刷新失败，显示缓存' })
  assert.ok(view.find({ type: 'Callout', text: /显示缓存/ }))
  await finish()
})

test('mixed slots expose meters, reset times, protected actions, use and per-slot refresh', async () => {
  const { view, actions, finish } = await fixture()
  assert.ok(view.find({ text: /当前账号 #1/ }))
  assert.ok(view.find({ type: 'Text', text: /重置/ }))
  assert.ok(view.find({ type: 'RelativeTime' }))
  assert.equal(view.findAll({ type: 'Progress' }).length, 6)
  assert.equal(view.find({ type: 'Progress', label: '周额度剩余' })?.props.value, 77)
  assert.ok(view.find({ text: 'node bridge/accounts.mjs login 4 --accept-terms' }))
  assert.ok(view.find({ testId: 'use-3' })?.disabled)
  assert.equal(view.find({ testId: 'refresh-4' }), null)
  await view.press({ testId: 'refresh-2' })
  await view.press({ testId: 'use-2' })
  assert.ok(view.find({ text: /当前账号 #2/ }))
  await view.press({ text: '自动选号' })
  await view.press({ text: '显示已用' })
  assert.equal(view.find({ type: 'Progress', label: '周额度已用' })?.props.value, 23)
  await view.press({ text: '显示剩余' })
  assert.deepEqual(actions, [
    { slot: 2, force: true }, { target: 2 }, { target: 'auto' },
    { key: 'displayMode', value: 'used' }, { key: 'displayMode', value: 'remaining' }
  ])
  await finish()
})

test('history is newest first, always remaining, supports all three styles and empty history', async () => {
  const state = seed()
  state.history = [...state.history, { ...state.history[0], at: '2026-12-25T12:15:00Z', currentRemaining: 62 }]
  const { view, actions, finish } = await fixture(state)
  assert.equal(view.find({ type: 'Table' }), null)
  await view.select({ type: 'Tabs' }, 'history')
  const table = view.find({ type: 'Table' })
  assert.ok(table)
  const rows = table.props.rows as { cells: Record<string, string> }[]
  assert.equal(rows[0].cells.current, '62%')
  assert.equal(rows[1].cells.weekly, '77%')
  assert.equal(rows[1].cells.ready, '2')
  assert.equal(rows[1].cells.slot, '#1')
  for (const text of ['紧凑', '完整', '进度条']) {
    await view.press({ text })
    assert.ok(view.find({ type: 'Button', text })?.disabled)
  }
  assert.deepEqual(actions, ['compact', 'verbose', 'bar'].map(value => ({ key: 'barStyle', value })))
  await view.post('quota.updated', { ...state, history: [] })
  assert.ok(view.find({ label: '还没有记录' }))
  await view.select({ type: 'Tabs' }, 'pool')
  assert.ok(view.find({ text: /当前账号 #1/ }))
  await finish()
})

test('first slot login uses the isolated bridge, and legacy snapshots have no invented slots', async () => {
  const state = seed()
  const slots = state.snapshot?.pool?.map(row => ({ ...row, status: 'signed-out' }))
  const { view, finish } = await fixture({ ...state, snapshot: readCache({ ...state.snapshot, pool: slots }) })
  assert.ok(view.find({ text: 'node bridge/accounts.mjs login 1 --accept-terms' }))
  await view.post('quota.updated', { ...state, snapshot: readCache({ ...state.snapshot, pool: undefined }) })
  assert.equal(view.findAll({ type: 'Card' }).length, 0)
  assert.equal(view.findAll({ type: 'Progress' }).length, 2)
  await finish()
})

test('failed requests offer a retry and never display raw errors', async () => {
  let offline = true
  const host = mockHost({ requests: { 'quota.state': () => {
    if (offline) throw Error('untrusted-diagnostic')
    return seed()
  } } })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '重试' }))
  assert.equal(JSON.stringify(view.tree()).includes('untrusted-diagnostic'), false)
  offline = false
  await view.press({ text: '重试' })
  assert.ok(view.find({ text: /当前账号 #1/ }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
