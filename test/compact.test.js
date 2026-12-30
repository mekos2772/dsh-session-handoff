import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { answeredRange, installCompaction } from '../compact.js'
import { definition } from '../policy.js'

test('desktop: real in-memory DSH compaction commits a checkpoint before step 78 without a network call',
  { skip: !process.versions.electron }, async t => {
    const sdk = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'))
    const { Context } = sdk('@deepseek-ai/cordis')
    const { BasicCompactionEngine } = sdk('@deepseek-ai/dsh-compaction-basic')
    const { checkSessionLog } = sdk('@deepseek-ai/dsh-session')
    const { Session } = sdk('@deepseek-ai/dsh-session-store')
    const { ArraySessionData } = sdk('@deepseek-ai/dsh-session-data')
    const { createUserMessage, createAssistantMessage } = sdk('@deepseek-ai/dsh-llm')
    const root = new Context()
    root.provide('sessionProjections')
    root.provide('tokenMeter')
    root.set('sessionProjections', { register: async () => ({}) })
    root.set('tokenMeter', {
      measure(s) {
        const nodes = s.surface.nodes.map(seq => ({ seq, tokens: 500, heuristicTokens: 500 }))
        return { nodes, totalTokens: nodes.length * 500, surfaceTokens: nodes.length * 500 }
      },
      estimateMessage: () => 20,
    })
    let failure
    class OfflineEngine extends BasicCompactionEngine {
      async compactRegion(...args) {
        try { return await super.compactRegion(...args) }
        catch (error) { failure = error; throw error }
      }
      async summarize() {
        return { summary: [{ type: 'text', text: 'Offline summary.' }], provider: 'test', model: 'test' }
      }
    }
    const engine = new OfflineEngine(root, { auto: false, quoteTokens: 0 })
    const log = checkSessionLog('in-memory', undefined, undefined, undefined, 'snapshot')
    const session = Session.fromData(new ArraySessionData(log, { getState: () => undefined }), { mode: 'create' })
    const agent = { id: session.id, session, options: {} }
    const def = definition(sdk('zod').z)
    const state = () => log.events.reduce(def.apply, def.init(session.header, 0))
    const errors = []
    const ctx = Object.assign(new EventEmitter(), {
      get: () => engine, agents: { get: () => agent }, agentPresets: {},
      logger: { warn: msg => errors.push(msg) }, effect: setup => t.after(setup()),
    })
    installCompaction(ctx, state, () => ({}), sdk('@deepseek-ai/dsh-compaction'))
    session.append('command/run', { commandId: 'user', name: 'handoff-skill', source: { kind: 'user' }, args: ' setup compact project archive-off on' })
    session.append('command/done', { commandId: 'user', kind: 'success', text: 'on' })
    session.append('turn/start', { turn: 1 })
    const content = [{ type: 'text', text: 'Example message.' }]
    session.append('user/message', createUserMessage({ content, source: { kind: 'user' } }), { surfaceOp: 'append' })
    const hook = ctx.listeners('agent/pre-step')[0]
    const decision = { kind: 'enter', messages: [], startsRequestSeries: true }
    const signal = new AbortController().signal
    for (let step = 1; step <= 156; step++) {
      assert.equal(await hook({ agent, signal }, async () => decision), decision)
      session.append('step/start', { turn: 1, step })
      const message = createAssistantMessage({ content, source: { provider: 'test', model: 'test' } })
      session.append('assistant/message', { turn: 1, step, message, stream: [] }, { surfaceOp: 'append' })
      session.append('step/end', { turn: 1, step })
    }
    if (failure) throw failure
    assert.deepEqual(errors, [])
    const ends = log.events.filter(e => e.type === 'compaction/end')
    assert.equal(ends.length, 2)
    assert.deepEqual(ends.map(e => log.events[e.seq + 1].data.step), [78, 156])
    assert.equal(state().count, 156)
    assert.equal(state().compactAt, 156)
    assert.equal(log.events[session.surface.nodes[0]].data.source.kind, 'compact-checkpoint')
    assert.equal(log.events[session.surface.nodes[1]].data.step, 155)
  })

test('leave unanswered input, tool results and initial system outside the balanced prefix', async () => {
  const types = ['system/message', 'assistant/message', 'tool/result', 'assistant/message', 'tool/result', 'user/message']
  const session = { surface: { nodes: [0, 6, 1, 2, 3, 4, 5], replaceGeneration: 1 },
    readEvents: async () => [...types, 'user/message'].map(type => ({ type })), deriveEventMessage: e => e }
  const pairing = { toolPairingBalancedBefore: (_, seq) => seq === 6, toolPairingBalancedAfter: (_, seq) => seq === 2 }
  assert.deepEqual(await answeredRange(session, pairing), { start: 6, end: 2 })
  assert.equal(await answeredRange(session, { ...pairing, toolPairingBalancedAfter: () => false }), null)
  const range = answeredRange(session, pairing)
  session.surface.replaceGeneration++
  assert.equal(await range, null)
})

function loop() {
  const state = { count: 6, compactAt: null, failedAt: null, settings: { enabled: true, trigger: 'compact' } }
  const pressure = { projectedTokens: 180000 }
  const session = { header: {}, surface: { nodes: [0, 1, 2], replaceGeneration: 0 },
    readEvents: async () => ['user/message', 'assistant/message', 'assistant/message'].map(type => ({ type })),
    deriveEventMessage: e => e }
  const agent = { id: 'main', session }
  const calls = [], warnings = []
  const backend = { async compactRegion(...args) { calls.push(args); state.compactAt = state.count + 1 } }
  let cleanup
  const ctx = Object.assign(new EventEmitter(), {
    agentPresets: { serviceFor: () => backend }, agents: { get: () => agent },
    effect: setup => { cleanup = setup() }, logger: { warn: msg => warnings.push(msg) },
  })
  const controls = installCompaction(ctx, () => state, () => pressure, {
    toolPairingBalancedBefore: () => true, toolPairingBalancedAfter: () => true,
  })
  const next = async () => ({ kind: 'enter', messages: [] })
  const run = (signal = new AbortController().signal) => ctx.listeners('agent/pre-step')[0]({ agent, signal }, next)
  return { ctx, agent, cleanup, controls, run, calls, warnings, backend, state, pressure }
}

test('pressure fires early, does not loop above threshold, and rearms after dropping below', async () => {
  const f = loop()
  await f.run(); assert.equal(f.state.compactAt, 7)
  for (let i = 7; i <= 40; i++) { f.state.count = i; await f.run() }
  assert.equal(f.calls.length, 1)
  f.pressure.projectedTokens--; await f.run()
  f.pressure.projectedTokens++; await f.run()
  assert.equal(f.calls.length, 2)
  assert.equal(f.state.compactAt, 41)
  assert.equal(f.state.count, 40)
})

test('failure does not reset a cycle, expose backend details, or retry on each step', async () => {
  const f = loop()
  const original = f.backend.compactRegion
  f.backend.compactRegion = async () => { throw new Error('private backend detail') }
  assert.equal((await f.run()).kind, 'enter')
  for (let i = 7; i < 18; i++) { f.state.count = i; await f.run() }
  assert.equal(f.state.compactAt, null)
  assert.equal(f.warnings.length, 1)
  assert.doesNotMatch(f.warnings[0], /private/)
  assert.match(f.controls.status(f.agent), /未成功/)
  f.backend.compactRegion = original
  f.state.count = 18; await f.run()
  assert.equal(f.calls.length, 1)
  assert.equal(f.state.compactAt, 19)
})

test('no duplicate jobs, and cancellation, switching, unload or disposal abort the summary', async () => {
  for (const cancel of [(f, controller) => controller.abort(), f => f.controls.reset(f.agent),
    f => f.ctx.emit('agent/disposed', { agent: f.agent }), f => f.cleanup()]) {
    const f = loop()
    const start = Promise.withResolvers()
    const controller = new AbortController()
    let calls = 0
    f.backend.compactRegion = async (_start, _end, _agent, signal) => {
      calls++; start.resolve(signal)
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    }
    const pending = f.run(controller.signal)
    const signal = await start.promise
    await f.run()
    assert.equal(calls, 1)
    cancel(f, controller)
    assert.equal(signal.aborted, true)
    await pending
    assert.equal(f.state.compactAt, null)
    assert.deepEqual(f.warnings, [])
  }
})

test('disabled, handoff, side, child, cancelled and empty histories never start a summary', async () => {
  for (const mutate of [f => { f.state.settings.enabled = false }, f => { f.state.settings.trigger = 'handoff' },
    f => { f.agent.session.header.origin = 'side' }, f => { f.agent.session.header.delegationDepth = 1 },
    f => { f.agent.session.surface.nodes = [] }, f => { f.state.pending = {} }, f => { f.state.failedAt = 5 }]) {
    const f = loop(); mutate(f); await f.run()
    assert.equal(f.calls.length, 0)
  }
  const f = loop(); await f.run(AbortSignal.abort())
  assert.equal(f.calls.length, 0)
})
