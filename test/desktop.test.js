import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { apply } from '../index.js'

// Runs inside the installed DSH Electron runtime, without attaching to a profile.
test('DSH command → session projection → scoped skill, replay and unload', { skip: !process.versions.electron }, async t => {
  const sdk = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'))
  const { Context } = sdk('@deepseek-ai/cordis')
  const { createScope } = sdk('@deepseek-ai/dsh-scope')
  const root = new Context()
  const skills = await root.plugin(sdk('@deepseek-ai/dsh-skill').default, {})
  const commands = await root.plugin(sdk('@deepseek-ai/dsh-commands').default, {})
  const transport = await root.plugin(sdk('@deepseek-ai/dsh-client-connection'), {})
  const agents = new Map()
  const owners = new Map()
  const subagents = { rootOf(agent) {
    if (!owners.has(agent)) throw new Error('no live owner')
    return owners.get(agent)
  } }
  const cleanup = []
  let def, onChange, section, tool
  const ctx = Object.assign(new EventEmitter(), {
    tools: { register: definition => { tool = definition } },
    connection: root.get('connection'),
    get: name => name === 'subagents' ? subagents : undefined,
    agents: { get: id => agents.get(id), list: () => [...agents.values()] },
    effect: install => cleanup.push(install()),
    commands: root.get('commands'),
    systemPrompt: { section: x => { section = x } },
    sessionProjections: {
      async register(d) { def = d; return { stateOf: session => session.state } },
      onChanged(fn) { onChange = fn },
      getProjections(session) { return { values: { contextPressure: session.pressure } } },
    },
  })
  const scopes = []
  t.after(async () => {
    for (const dispose of cleanup.reverse()) await dispose()
    for (const scope of scopes) await scope.dispose()
    await transport.dispose()
    await commands.dispose(); await skills.dispose()
  })
  await apply(ctx)
  const api = ctx.connection.createSharedFetchHandler('/api')
  const request = new Request('http://localhost/api/session-handoff/target?source=missing')
  const response = await api.fetch(request, ctx.connection.browserPeer)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { target: null })
  const denied = await api.fetch(request, { principal: { kind: 'guest' } })
  assert.equal(denied.status, 403)
  function create(id, log = [], inherited = 0, header = {}) {
    const session = {
      id, header, state: log.reduce(def.apply, def.init(header, inherited)),
      get seq() { return log.length },
      async readEvents() { return [...log] },
      deriveEventMessage(event) { return event.data.message },
      append(type, data) {
        if (Array.isArray(type)) return type.map(args => this.append(...args))
        const event = { type, data, seq: log.length }
        log.push(event)
        const before = def.wire.view(this.state)
        this.state = def.stateSchema.parse(def.apply(this.state, event))
        const after = def.wire.viewSchema.parse(def.wire.view(this.state))
        if (before !== after) onChange(this, def.key, after, event.seq)
        return event
      },
    }
    const agent = { id, session, log }
    const scope = createScope(root, agent)
    scopes.push(scope); agent.ctx = scope.ctx
    agents.set(id, agent)
    ctx.emit('agent/created', { agent })
    return agent
  }
  const first = create('a'), other = create('b')
  const get = agent => root.get('skills').get('session-handoff', { scope: agent })
  const command = async action => (await ctx.commands.execute(first, `/handoff-skill ${action}`, [], new AbortController().signal)).result
  assert.equal(section.text(first), '')
  assert.equal(await get(first), undefined)
  assert.match((await command('status')).text, /session-handoff: OFF · 项目完成暂停 · 第 0 步/)
  assert.equal((await command('bad')).kind, 'error')
  assert.equal((await command('on')).kind, 'success')
  assert.match((await get(first)).content, /新会话接棒步骤/)
  assert.match(section.text(first), /已开启 session-handoff/)
  assert.equal(await get(other), undefined)
  assert.equal(await get(create('fork', [...first.log], first.log.length)), undefined)
  const restored = create('restored', [...first.log])
  assert.equal((await get(restored)).name, 'session-handoff')
  for (let i = 0; i < 77; ++i) first.session.append('step/start', { turn: 1, step: i + 1 })
  assert.match(section.text(first), /已达到自动交接阈值/)

  const ai = (agent, action, signal = new AbortController().signal) => tool.execute({ action }, { agent, signal })
  const step = (agent, n) => {
    for (let i = 1; i <= n; i++) agent.session.append('step/start', { turn: 1, step: i })
  }
  const human = async (agent, action) => (await ctx.commands.execute(agent, `/handoff-skill ${action}`, [], new AbortController().signal)).result

  await t.test('step 40 denies every AI change; user controls and step 41 work even when off', async () => {
    assert.equal(tool.name, 'session_handoff')
    assert.deepEqual(tool.parameters.properties.action.enum, ['status', 'on', 'off', 'continuous', 'project', 'complete',
      'compact', 'handoff', 'archive-on', 'archive-off', 'previous', 'archives', 'archive'])
    const main = create('boundary')
    step(main, 40)
    assert.match(await ai(main, 'status'), /OFF.*40 步/)
    for (const action of ['on', 'off', 'project', 'continuous', 'complete', 'compact', 'handoff', 'archive-on', 'archive-off']) {
      await assert.rejects(ai(main, action), /41 步/)
    }
    assert.equal(main.log.length, 40)
    assert.equal((await human(main, 'project')).kind, 'success')
    assert.deepEqual(main.session.state.settings, { enabled: false, mode: 'project', paused: false, trigger: 'handoff', autoArchive: false })
    step(main, 1)
    assert.match(await ai(main, 'on'), /ON.*项目完成暂停.*41 步/)
    assert.match(section.text(main), /调用 session_handoff/)
    assert.equal(main.log.at(-2).data.source.kind, 'session-handoff-ai')
    assert.ok(await get(main))
    assert.match(await ai(main, 'complete'), /PAUSED/)
    assert.deepEqual(main.session.state.settings, { enabled: false, mode: 'project', paused: true, trigger: 'handoff', autoArchive: false })
    assert.equal(await get(main), undefined)
    const replay = create('paused-replay', [...main.log])
    assert.deepEqual(replay.session.state, main.session.state)
    assert.match((await human(main, 'on')).text, /ON/)
    assert.match(await ai(main, 'continuous'), /ON.*保持开启/)
    await assert.rejects(ai(main, 'complete'), /项目完成暂停/)
    assert.match(await ai(main, 'off'), /OFF/)
    assert.match(await ai(main, 'project'), /OFF.*项目完成暂停/)
    await assert.rejects(ai(main, 'on', AbortSignal.abort()), /abort/i)
    assert.equal(main.session.state.settings.enabled, false)
    assert.equal((await human(main, 'reset')).kind, 'error')
  })

  await t.test('child, side, stale and inherited contexts never borrow step authority', async () => {
    for (const header of [{ origin: 'side' }, { origin: 'subagent' }, { delegationDepth: 1 }]) {
      const member = create('blocked-' + JSON.stringify(header), [], 0, header)
      step(member, 41)
      await assert.rejects(ai(member, 'on'), /仅当前主会话/)
      assert.equal((await human(member, 'project')).kind, 'error')
    }
    await assert.rejects(ai({ ...first }, 'on'), /仅当前主会话/)
    await assert.rejects(ai(undefined, 'on'), /仅当前主会话/)
    const branch = create('branch', [...first.log], first.log.length)
    await assert.rejects(ai(branch, 'on'), /41 步/)
    assert.match((await human(branch, 'on')).text, /ON.*0 步/)
    assert.equal((await human(branch, 'project')).kind, 'success')
    assert.match(section.text(branch), /不凑步数/)
    assert.match((await human(branch, 'complete')).text, /PAUSED/)
  })

  await t.test('UI and tool share the same operation results and effects', async () => {
    const manual = create('manual'), automated = create('automated')
    step(manual, 41); step(automated, 41)
    for (const action of ['compact', 'handoff', 'on', 'archive-on', 'archive-off', 'project', 'complete', 'on', 'continuous', 'off']) {
      assert.equal((await human(manual, action)).text, await ai(automated, action))
      assert.deepEqual(manual.session.state.settings, automated.session.state.settings)
    }
  })

  await t.test('dialog setup commits atomically; unavailable backend cannot silently enable handoff', async () => {
    const main = create('chooser')
    ctx.agentPresets = { serviceFor: () => undefined }
    const failed = await human(main, 'setup compact continuous archive-on on')
    assert.equal(failed.kind, 'error')
    assert.match(failed.text, /compaction-basic/)
    assert.equal(main.session.state.settings.enabled, false)
    assert.equal(main.session.state.settings.trigger, 'handoff')
    const saved = await human(main, 'setup compact continuous archive-on')
    assert.match(saved.text, /OFF.*保持开启.*自动压缩/)
    assert.equal(main.session.state.settings.enabled, false)
    assert.equal((await human(main, 'on')).kind, 'error')
    ctx.agentPresets.serviceFor = () => ({ compactRegion() {} })
    assert.equal((await human(main, 'setup compact continuous archive-on on')).kind, 'success')
    step(main, 77)
    assert.match(section.text(main), /当前为自动压缩/)
    assert.doesNotMatch(section.text(main), /已达到自动交接阈值|使用 DSH 的 write/)
    assert.match(await ai(main, 'status'), /保持开启.*自动压缩/)
    main.session.append('compaction/end', { turn: 2, compactionId: 'local' })
    assert.equal(main.session.state.compactAt, 78)
    assert.match(await ai(main, 'status'), /156 步/)
    assert.match(await ai(main, 'project'), /项目完成暂停.*77 步/)
    assert.deepEqual(create('choice-replay', [...main.log]).session.state, main.session.state)
    assert.equal((await human(main, 'handoff')).kind, 'success')
    assert.match(section.text(main), /已达到自动交接阈值/)
    assert.equal(main.session.state.settings.autoArchive, true)
    assert.match(await ai(main, 'complete'), /PAUSED/)
  })

  await t.test('two consecutive handoffs inherit before prompt, reset steps and preserve manual overrides on rejection', async () => {
    const cwd = '/isolated'
    const after = ['# HANDOFF', ...[1,2,3,4,5].map(n => `## ${n}. 测试\n- 下一步`)].join('\n')
    const targets = []
    function fresh(id) {
      return Object.assign(create(id), {
        status: 'idle', inbox: { nextStep: [], nextTurn: [] }, model: { current: () => ({}), select() {} },
      })
    }
    let accept = true, edit = false, expected = 'project'
    let archive = false
    const archived = []
    ctx.agents.withoutInitiator = fn => fn()
    Object.assign(ctx, {
      logger: { warn() {} },
      workspaceRegistry: { resolveBySession: () => ({ id: 'project', getSessionHeaders: () => archived.map(id => ({ id, createdAt: 100 })) }),
        environments: { mainDirectory: () => cwd }, archivedSessionIds: archived, pinnedSessionIds: [],
        archiveSession: async id => { archived.push(id) } },
      sessionQuery: {
        async observeSession(id) {
          return { header: { id }, events: agents.get(id).log, cursor: agents.get(id).log.length - 1, inheritedEventCount: 0, [Symbol.dispose]() {} }
        },
        async readTitleSnapshots(ids) {
          return ids.map(id => ({ status: 'fulfilled', sessionId: id, value: { session: { id, createdAt: 100 }, title: { title: 'Earlier work' } } }))
        },
      },
      workingDirectory: { get: () => cwd, host: () => undefined },
      agentPresets: { presetForSession: () => 'code' }, permissionPresets: { current: () => 'workspace-write' },
      sessionTitle: { rename() {} },
      fs: { lstat: async () => ({ type: 'file', version: '1', size: 200 }), resolve: async x => x,
        processPath: x => x, readText: async () => after },
      sessionController: {
        async create() {
          const target = fresh('next-' + targets.length)
          targets.push(target)
          return { sessionId: target.id }
        },
        async prompt({ sessionId }) {
          const next = agents.get(sessionId)
          assert.equal(next.session.state.count, 0)
          assert.deepEqual(next.session.state.settings, { enabled: true, mode: expected, paused: false, trigger: 'handoff', autoArchive: archive })
          assert.equal(next.log[0].data.source.kind, 'session-handoff-relay')
          assert.ok(await get(next))
          if (edit) await human(next, 'project')
          return { accepted: accept }
        },
      },
    })
    async function relay(source) {
      ctx.emit('tools/result', { agent: source, name: 'write', signal: new AbortController().signal },
        { value: { path: cwd + '/HANDOFF.md', after } })
      ctx.emit('session/event', source.session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
      ctx.emit('agent/status', { agent: source, status: 'idle' })
      const req = new Request(`http://localhost/api/session-handoff/target?source=${source.id}`)
      return (await (await api.fetch(req, ctx.connection.browserPeer)).json()).target
    }
    const origin = fresh('origin')
    await human(origin, 'on')
    step(origin, 78)
    assert.equal(await relay(origin), 'next-0')
    const next = targets[0]
    assert.equal(create('restore-next', [...next.log]).session.state.settings.enabled, true)
    assert.equal(create('fork-next', [...next.log], next.log.length).session.state.settings.enabled, false)
    await assert.rejects(ai(next, 'off'), /41 步/)
    step(next, 41)
    expected = 'continuous'
    await ai(next, expected)
    step(next, 37)
    assert.equal(await relay(next), 'next-1')
    assert.equal(targets[1].session.state.settings.mode, expected)
    assert.equal(create('restore-continuous', [...targets[1].log]).session.state.settings.mode, 'continuous')
    accept = false
    step(targets[1], 78)
    assert.equal(await relay(targets[1]), null)
    assert.equal(targets[2].session.state.settings.enabled, false)
    assert.equal(await get(targets[2]), undefined)
    edit = true
    const retry = fresh('user-change')
    await human(retry, 'continuous')
    await human(retry, 'on'); step(retry, 78)
    assert.equal(await relay(retry), null)
    assert.deepEqual(targets[3].session.state.settings, { enabled: true, mode: 'project', paused: false, trigger: 'handoff', autoArchive: false })
    assert.equal(targets[2].session.state.previous, null)
    assert.equal(targets[3].session.state.previous, null)
    assert.deepEqual(archived, [])
    accept = true; edit = false; archive = true; expected = 'project'
    const a = fresh('chain-A')
    await human(a, 'setup handoff project archive-on on')
    const addText = (s, text) => s.session.append('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] })
    addText(a, 'Alpha message')
    step(a, 78)
    assert.equal(await relay(a), 'next-4')
    const b = targets[4]
    assert.equal(b.session.state.previous.id, 'chain-A')
    assert.match(await ai(b, 'previous'), /Alpha message/)
    assert.match((await human(b, 'previous')).text, /Alpha message/)
    assert.match(section.text(b), /previous/)
    assert.equal(create('history-fork', [...b.log], b.log.length).session.state.previous, null)
    assert.equal(create('history-resume', [...b.log]).session.state.previous.id, a.id)
    addText(b, 'Beta message')
    step(b, 78)
    assert.equal(await relay(b), 'next-5')
    const c = targets[5]
    assert.deepEqual(archived, [a.id])
    addText(b, 'not part of the handoff')
    assert.match(await ai(c, 'previous'), /Beta message/)
    assert.doesNotMatch(await ai(c, 'previous'), /not part of/)
    const index = JSON.parse(await ai(c, 'archives'))
    assert.equal(index.archives[0].sessionId, a.id)
    const args = { action: 'archive', sessionId: a.id, page: 1 }
    const result = await tool.execute(args, { agent: c, signal: new AbortController().signal })
    assert.match(result, /Alpha message/)
    assert.equal((await human(c, `archive ${a.id} 1`)).text, result)
    assert.equal((await human(c, `archive ${b.id}`)).kind, 'error')
    accept = false
    step(c, 78)
    assert.equal(await relay(c), null)
    assert.deepEqual(archived, [a.id])
  })

  const spawn = create('spawn', [], 0, { origin: 'subagent', parentSession: first.id })
  const fork = create('child-fork', [...first.log], first.log.length, { origin: 'subagent', delegationDepth: 1 })
  const unrelated = create('another-tree', [], 0, { origin: 'subagent' })
  const detached = create('unowned', [], 0, { origin: 'subagent' })
  await t.test('only managed local children inherit a live root, never its full skill', async () => {
    assert.equal(await get(spawn), undefined)
    owners.set(spawn, first); owners.set(fork, first); owners.set(unrelated, other)
    ctx.emit('subagent/start', { id: spawn.id, local: false })
    assert.equal(await get(spawn), undefined)
    for (const child of [spawn, fork, unrelated, detached]) {
      ctx.emit('subagent/start', { id: child.id, local: true })
    }
    for (const child of [spawn, fork]) {
      assert.match((await get(child)).content, /子代理专用/)
      assert.match(section.text(child), /不写根目录 HANDOFF/)
      assert.doesNotMatch(section.text(child), /已达到|使用 DSH 的 write/)
      assert.equal(child.session.state.count, 0)
      assert.equal(child.session.state.settings.enabled, false)
    }
    assert.equal(await get(unrelated), undefined)
    assert.equal(section.text(detached), '')
  })

  await t.test('step and token thresholds are independent of siblings and inherited steps', () => {
    for (let i = 1; i <= 76; ++i) fork.session.append('step/start', { turn: 1, step: i })
    assert.doesNotMatch(section.text(fork), /已达到/)
    fork.session.append('step/start', { turn: 2, step: 1 })
    assert.match(section.text(fork), /已达到子代理交接阈值/)
    assert.doesNotMatch(section.text(spawn), /已达到/)
    spawn.session.pressure = { projectedTokens: 180000 }
    assert.match(section.text(spawn), /已达到子代理交接阈值/)
    assert.equal(first.session.state.count, 77)
  })

  await t.test('child controls cannot diverge and live root toggles propagate', async () => {
    const childCommand = async action => (await ctx.commands.execute(spawn, `/handoff-skill ${action}`, [], new AbortController().signal)).result
    assert.equal((await childCommand('off')).kind, 'error')
    assert.match((await childCommand('status')).text, /ON.*跟随主会话/)
    await command('off')
    assert.equal(await get(spawn), undefined)
    assert.equal(section.text(fork), '')
    assert.match((await childCommand('status')).text, /OFF/)
    await command('on')
    assert.match((await get(fork)).content, /子代理专用/)
    assert.match(section.text(fork), /已达到子代理交接阈值/)
    assert.equal(await get(unrelated), undefined)
  })

  assert.equal((await command('off')).kind, 'success')
  assert.equal(await get(first), undefined)
  assert.equal(section.text(first), '')
  assert.equal((await get(restored)).name, 'session-handoff')
  while (cleanup.length) await cleanup.pop()()
  assert.equal(await get(restored), undefined)
})
