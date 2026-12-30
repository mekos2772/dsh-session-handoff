import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'

// Load the real Client plugin without mounting the composer or creating sessions.
const elementCall = mock.fn()
let plugin
globalThis.window = { __ModuleLoader__: { load(entry) {
  plugin = entry.factory(() => ({ createElement: elementCall }))
} } }
try { await import('../client.js') } finally { delete globalThis.window }

test('composer actions unwrap the desktop RPC envelope without retrying or flagging success', async t => {
  let slot, reply
  const calls = []
  plugin.apply({
    connection: { interactions: 'observe' },
    effect: fn => t.after(fn()), locale: { register: () => () => {} },
    slots: { inject: (_, install) => install(), register: (_, render) => { slot = render } },
    remote: { commands: { execute: async (...args) => { calls.push(args); return reply } } },
  })
  // Inspect the callback passed to the registered slot; no React rendering or live RPC.
  slot({ sessionId: 'session' })
  const { sendAction } = elementCall.mock.calls.at(-1).arguments[1]
  for (const action of ['on', 'off', 'continuous', 'project', 'setup compact continuous archive-off on', 'setup handoff project archive-on']) {
    reply = { ok: true, value: { commandId: 'test', result: { kind: 'success' } } }
    assert.equal(await sendAction('session', action), null)
    assert.deepEqual(calls.at(-1), ['session', `/handoff-skill ${action}`, []])
  }
  reply = { ok: true, value: { commandId: 'test', result: { kind: 'error' } } }
  assert.equal(await sendAction('session', 'on'), 'failed')
  reply.value.result.text = '请检查 DSH 的 compaction-basic 插件'
  assert.equal(await sendAction('session', 'compact'), 'unavailable')
  reply = { ok: true, value: undefined }
  assert.equal(await sendAction('session', 'project'), 'missing')
  reply = { ok: false, error: { code: 'DISCONNECTED' } }
  assert.equal(await sendAction('session', 'continuous'), 'connection')
  assert.equal(calls.length, 10)
})

function observable(value) {
  const listeners = new Set()
  return {
    listeners, getSnapshot: () => value,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    set(next) { value = next; for (const fn of listeners) fn() },
  }
}

function client(t) {
  const id = 'source/id'
  const enabled = observable({ enabled: true, mode: 'continuous', paused: false })
  const retention = observable({ retainedBy: { mainView: 1 } })
  const panel = observable({ activePanelId: null })
  const opened = [], requests = [], cleanup = []
  let status
  const session = { projections: { faceOf: key => {
    assert.equal(key, 'sessionHandoffSettings')
    return enabled
  } } }
  plugin.apply({
    connection: { interactions: 'answer' },
    remote: { $on(name, fn) {
      assert.equal(name, 'api-session/status')
      status = fn
    } },
    slots: { inject() {} }, locale: { register: () => () => {} },
    effect(fn) { cleanup.push(fn()) },
    sessions: { binding: key => key === id ? { session } : undefined, retainInfo: () => retention },
    layout: { panelInfo: panel },
    uiWorkspace: { openSession: target => opened.push(target) },
  })
  const dispose = () => { while (cleanup.length) cleanup.pop()() }
  t.after(dispose)
  t.mock.method(globalThis, 'fetch', (url, { signal }) => new Promise(resolve => {
    requests.push({ url, signal, resolve })
  }))
  return { id, enabled, retention, panel, opened, requests, status, dispose }
}

test('only a live idle event for the visible enabled source opens its accepted target once', async t => {
  const c = client(t)
  c.status(c.id, true)
  c.status('another', false)
  assert.equal(c.requests.length, 0)
  c.status(c.id, false); c.status(c.id, false)
  assert.equal(c.requests.length, 1)
  assert.equal(c.requests[0].url, 'api/session-handoff/target?source=source%2Fid')
  c.status('destination', true)
  c.requests[0].resolve(Response.json({ target: 'destination' }))
  await setImmediate()
  c.status(c.id, false)
  assert.equal(c.requests.length, 1)
  assert.deepEqual(c.opened, ['destination'])
  assert.equal(c.retention.listeners.size + c.panel.listeners.size, 0)
})

test('no target, refused lookup and self-target leave the original page alone', async t => {
  const c = client(t)
  for (const response of [Response.json({ target: null }), new Response(null, { status: 403 }), Response.json({ target: c.id })]) {
    c.status(c.id, true); c.status(c.id, false)
    c.requests.at(-1).resolve(response)
    await setImmediate()
  }
  assert.equal(c.requests.length, 3)
  assert.deepEqual(c.opened, [])
})

test('inactive conversations and other panels do not query a target', t => {
  const c = client(t)
  c.enabled.set({ enabled: false }); c.status(c.id, false)
  c.enabled.set({ enabled: true, trigger: 'compact' }); c.status(c.id, false)
  c.enabled.set({ enabled: true, mode: 'project' })
  c.panel.set({ activePanelId: 'settings' }); c.status(c.id, false)
  c.panel.set({ activePanelId: null })
  c.retention.set({ retainedBy: { recentView: 1 } }); c.status(c.id, false)
  assert.equal(c.requests.length, 0)
})

for (const [reason, change] of Object.entries({
  switchedAwayAndBack(c) {
    c.retention.set({ retainedBy: {} })
    c.retention.set({ retainedBy: { mainView: 1 } })
  },
  openedAndClosedPanel(c) {
    c.panel.set({ activePanelId: 'settings' })
    c.panel.set({ activePanelId: null })
  },
  newTurn: c => c.status(c.id, true),
  switchedToCompaction: c => c.enabled.set({ enabled: true, trigger: 'compact' }),
  paused: c => c.enabled.set({ enabled: false, mode: 'project', paused: true }),
  disabled: c => c.enabled.set({ enabled: false, mode: 'continuous', paused: false }),
  unloaded: c => c.dispose(),
})) {
  test(`a late response cannot take over after ${reason}`, async t => {
    const c = client(t)
    c.status(c.id, false)
    change(c)
    // Even if the transport returns after cancellation, it must not navigate.
    c.requests[0].resolve(Response.json({ target: 'destination' }))
    await setImmediate()
    assert.deepEqual(c.opened, [])
    assert.equal(c.retention.listeners.size + c.panel.listeners.size, 0)
  })
}
