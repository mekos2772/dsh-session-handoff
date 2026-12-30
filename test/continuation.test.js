import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { installContinuation, RESUME } from '../continuation.js'
import { guidance } from '../policy.js'

const cwd = '/workspace'
const after = ['# 任务交接单（HANDOFF）', ...[1, 2, 3, 4, 5].map(i => `## ${i}. 小节\n- 已核对内容`)].join('\n')
const change = { path: cwd + '/HANDOFF.md', after }
const model = { provider: 'fixture', model: 'fixture', reasoningEffort: 'high' }

function harness() {
  const state = { settings: { enabled: true, mode: 'continuous' }, count: 78 }
  const pressure = {}
  const requests = [], messages = [], titles = [], selected = []
  const agent = id => ({ id, session: { id, header: {} }, status: 'idle',
    model: { current: () => model, select: route => selected.push(route) },
    inbox: { nextTurn: [], nextStep: [] } })
  const first = agent('first'), second = agent('second')
  const agents = new Map([[first.id, first]])
  const workspace = { id: 'project', defaultEnvironmentId: 'local' }
  let cleanup
  const ctx = Object.assign(new EventEmitter(), {
    effect: fn => { cleanup = fn() }, logger: { warn() {} },
    agents: { get: id => agents.get(id), withoutInitiator: fn => fn() },
    workspaceRegistry: { resolveBySession: () => workspace, environments: { mainDirectory: () => cwd } },
    workingDirectory: { get: () => cwd, host: () => undefined },
    agentPresets: { presetForSession: () => 'coding' },
    permissionPresets: { current: () => 'workspace-write' },
    sessionTitle: { rename: (_, title) => titles.push(title) },
    fs: { lstat: async () => ({ type: 'file', version: 'one', size: 512 }),
      resolve: async path => path, processPath: p => p, readText: async () => after },
    sessionController: {
      async create(request) {
        requests.push(request)
        agents.set(second.id, second)
        return { sessionId: second.id }
      },
      async prompt(message) { messages.push(message); return { accepted: true } },
    },
  })
  const relay = installContinuation(ctx, () => state, () => pressure, (next, mode) => {
    next.settings = { enabled: true, mode }
    return () => { delete next.settings }
  })
  function write(value = change, name = 'write', isError = false) {
    ctx.emit('tools/result', { name, agent: first, signal: new AbortController().signal }, { isError, value })
  }
  function finish(kind = 'completed') {
    ctx.emit('session/event', first.session, { type: 'turn/end', data: { reason: { kind } } })
    ctx.emit('agent/status', { agent: first, status: 'idle' })
  }
  return { ctx, first, second, state, pressure, write, finish, relay, cleanup, requests, messages, titles, selected }
}

test('step 78 is prompted before admission; stable across later steps; disabled is silent', () => {
  const policy = (count, tokens = 0) => guidance({ count, settings: { enabled: true, mode: 'continuous' } }, { projectedTokens: tokens })
  assert.doesNotMatch(policy(76, 179999), /已达到自动交接阈值/)
  assert.match(policy(77), /已达到自动交接阈值/)
  assert.equal(policy(77), policy(78))
  assert.equal(policy(77), policy(2, 180000))
  assert.equal(guidance({ settings: { enabled: false }, count: 78 }, { pressureTokens: 999999 }), '')
})

test('one fresh session and only the fixed prompt after a verified write and idle', async () => {
  const h = harness()
  h.write(); h.write()
  assert.equal(h.requests.length, 0)
  h.finish(); h.finish(); await setImmediate()
  h.write(); h.finish(); await setImmediate()
  assert.deepEqual(h.requests, [{ workspaceId: 'project', agentPreset: 'coding' }])
  assert.deepEqual(h.selected, [model])
  assert.deepEqual(h.second.settings, { enabled: true, mode: 'continuous' })
  assert.match(h.titles[0], /^自动续接/)
  assert.equal(h.messages.length, 1)
  assert.equal(h.messages[0].sessionId, h.second.id)
  assert.deepEqual(h.messages[0].content, [{ type: 'text', text: RESUME }])
  assert.match(h.relay.status(h.first), /已发送/)
  assert.equal(await h.relay.target(h.first), h.second.id)
  assert.equal(await h.relay.target(h.second), null)
  h.ctx.emit('session/event', h.first.session, { type: 'turn/start' })
  assert.equal(await h.relay.target(h.first), null)
})

test('an idle lookup waits for prompt acceptance, not just session creation', async () => {
  const h = harness()
  let accept
  h.ctx.sessionController.prompt = () => new Promise(resolve => { accept = resolve })
  h.write()
  assert.equal(await h.relay.target(h.first), null)
  h.finish()
  let opened
  const lookup = h.relay.target(h.first).then(id => { opened = id })
  await setImmediate()
  assert.equal(h.requests.length, 1)
  assert.equal(opened, undefined)
  accept({ accepted: true })
  await lookup
  assert.equal(opened, h.second.id)
})

test('disabling or starting another turn invalidates a pending navigation', async () => {
  for (const cancel of [
    h => h.relay.reset(h.first),
    h => h.ctx.emit('session/event', h.first.session, { type: 'turn/start' }),
  ]) {
    const h = harness()
    h.write(); h.finish()
    const lookup = h.relay.target(h.first)
    cancel(h)
    assert.equal(await lookup, null)
  }
})

test('token trigger and apply_patch receipt can also launch', async () => {
  const h = harness()
  h.state.count = 40
  h.pressure.pressureTokens = 180000
  h.write({ operations: [{ status: 'completed', changes: [change] }] }, 'apply_patch')
  h.finish(); await setImmediate()
  assert.equal(h.messages.length, 1)
})

for (const [reason, setup] of Object.entries({
  disabled: h => { h.state.settings.enabled = false },
  compact: h => { h.state.settings.trigger = 'compact' },
  early: h => { h.state.count = 77 },
  subagent: h => { h.first.session.header.origin = 'subagent' },
  nested: h => { h.first.session.header.delegationDepth = 2 },
  side: h => { h.first.session.header.origin = 'side' },
  remote: h => { h.ctx.workingDirectory.host = () => ({ id: 'remote' }) },
  symlink: h => { h.ctx.fs.lstat = async () => ({ type: 'symlink' }) },
  stale: h => { h.ctx.fs.readText = async () => 'old' },
  worktree: h => { h.ctx.workspaceRegistry.environments.mainDirectory = () => '/another' },
  queued: h => { h.first.inbox.nextTurn.push({}) },
  changedPermission: h => {
    h.ctx.permissionPresets.current = s => s === h.first.session ? 'workspace-write' : 'danger-full-access'
  },
  replacedAfterCheck: h => {
    let version = 0
    h.ctx.fs.lstat = async () => ({ type: 'file', version: ++version })
  },
})) {
  test(`no prompt when ${reason}`, async () => {
    const h = harness()
    setup(h); h.write(); h.finish(); await setImmediate()
    assert.equal(h.messages.length, 0)
    assert.equal(await h.relay.target(h.first), null)
  })
}

test('old files, invalid notes, failed writes, cancellation and disposal do not start sessions', async () => {
  for (const arrange of [
    h => {}, h => h.write(change, 'write', true), h => h.write({ ...change, after: '# partial' }),
    h => h.write({ ...change, path: cwd + '/sub/HANDOFF.md' }),
    h => { h.write(); h.finish('aborted') }, h => { h.write(); h.relay.reset(h.first) },
    h => { h.write(); h.finish(); h.cleanup() },
  ]) {
    const h = harness()
    arrange(h); h.finish(); await setImmediate()
    assert.equal(h.requests.length, 0)
  }
})

test('prompt rejection gives an explicit manual fallback and never silently retries', async () => {
  const h = harness()
  h.state.settings.mode = 'project'
  h.ctx.sessionController.prompt = async () => {
    assert.deepEqual(h.second.settings, { enabled: true, mode: 'project' })
    return { accepted: false }
  }
  h.write(); h.finish(); await setImmediate()
  h.write(); h.finish(); await setImmediate()
  assert.equal(h.requests.length, 1)
  assert.match(h.relay.status(h.first), /手动续接/)
  assert.equal(h.second.settings, undefined)
  assert.equal(await h.relay.target(h.first), null)
})

test('the latest mode at admission is inherited, not the mode at write time', async () => {
  const h = harness()
  h.write(); h.finish()
  h.state.settings.mode = 'project'
  assert.equal(await h.relay.target(h.first), h.second.id)
  assert.deepEqual(h.second.settings, { enabled: true, mode: 'project' })
  assert.equal(h.messages.length, 1)
})

test('completion after a write prevents launch; token pressure alone cannot bypass pause', async () => {
  const h = harness()
  h.write()
  h.state.settings = { enabled: false, mode: 'project', paused: true }
  h.pressure.projectedTokens = 200000
  h.finish(); h.write(); h.finish(); await setImmediate()
  assert.equal(h.requests.length, 0)
})
