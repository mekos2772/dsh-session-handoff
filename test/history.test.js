import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveOlder, readHistory } from '../history.js'

const text = text => ({ type: 'text', text })
const user = (body, kind = 'user') => ({ type: 'user/message', data: { source: { kind }, content: [text(body)] } })
function fixture() {
  const headers = ['A', 'B', 'C', 'hidden', 'side', 'child'].map((id, createdAt) => ({ id, createdAt }))
  headers[4].origin = 'side'; headers[5].delegationDepth = 1
  const workspace = { id: 'work', getSessionHeaders: () => headers }
  const events = [user('inherited'), user('old question'), user('context', 'runtime-context'),
    user('summary', 'compact-checkpoint'), { type: 'tool/result', data: {} },
    { type: 'assistant/message', data: { message: { content: [text('old answer'),
      { type: 'reasoning', text: 'internal' }, { type: 'tool-call', text: 'arguments' }] } } }]
  const previous = { id: 'A', workspaceId: 'work', end: events.length }
  const settings = { enabled: true, trigger: 'handoff', autoArchive: true }
  const state = { previous, settings }
  const source = { id: 'B', session: { header: headers[1] } }
  const agents = new Map([['B', source]])
  const archives = [], opened = [], released = []
  const registry = {
    archivedSessionIds: [], pinnedSessionIds: [],
    resolveBySession: id => headers.some(h => h.id === id) ? workspace : undefined,
    async archiveSession(...args) { archives.push(args); this.archivedSessionIds.push(args[0]) },
  }
  const ctx = { agents, workspaceRegistry: registry, sessionQuery: {
    async observeSession(id) {
      opened.push(id)
      return { header: headers.find(h => h.id === id), events, cursor: events.length - 1, inheritedEventCount: 1, [Symbol.dispose]() { released.push(id) } }
    },
    async readTitleSnapshots(ids) {
      return ids.map(sessionId => ({ sessionId, status: 'fulfilled', value: { session: headers.find(h => h.id === sessionId), title: { title: `Title ${sessionId}` } } }))
    },
  } }
  const controller = new AbortController()
  const read = (action, sessionId, page) => readHistory(ctx, source, () => state, { action, sessionId, page }, controller.signal)
  const archive = () => archiveOlder(ctx, source, 'C', () => state, controller.signal)
  return { ctx, source, state, controller, headers, events, registry, agents, archives, opened, released, read, archive }
}

test('previous stops at handoff and contains own visible chat only', async () => {
  const f = fixture()
  f.events.push(user('after handoff'))
  const result = await f.read('previous')
  assert.match(result, /old question.*old answer/s)
  assert.doesNotMatch(result, /after handoff|inherited|internal|context|arguments|summary/)
  assert.deepEqual(f.released, ['A'])
  f.state.previous.workspaceId = 'elsewhere'
  await assert.rejects(f.read('previous'), /没有可验证/)
  f.state.previous = null
  await assert.rejects(f.read('previous'), /没有可验证/)
  assert.deepEqual(f.opened, ['A'])
})

test('only same-workspace archived main sessions appear; listing does not open transcripts', async () => {
  const f = fixture()
  f.registry.archivedSessionIds.push('A', 'side', 'child', 'B', 'foreign')
  const data = JSON.parse(await f.read('archives'))
  assert.deepEqual(data.archives.map(a => a.sessionId), ['A'])
  assert.deepEqual(f.opened, [])
  for (const id of ['side', 'child', 'B', 'foreign', 'hidden', undefined]) {
    await assert.rejects(f.read('archive', id), /archives/)
  }
  assert.deepEqual(f.opened, [])
  assert.match(await f.read('archive', 'A'), /old answer/)
  assert.deepEqual(f.released, ['A'])
  assert.deepEqual(f.archives, [])
})

test('pagination is newest first and long messages remain accessible', async () => {
  const f = fixture()
  f.events.push(user('begin' + 'x'.repeat(6500) + 'end'))
  f.registry.archivedSessionIds.push('A')
  const first = await f.read('archive', 'A', 1)
  assert.ok(first.length < 6100)
  assert.match(first, /第 2 页.*end/s)
  assert.doesNotMatch(first, /begin/)
  assert.match(await f.read('archive', 'A', 2), /已到开头.*old question.*begin/s)
  for (const page of [0, -1, 2.5, NaN]) await assert.rejects(f.read('archive', 'A', page), /页码/)
  for (let i = 0; i < 20; i++) {
    f.headers.push({ id: `other-${i}`, createdAt: 10 + i })
    f.registry.archivedSessionIds.push(`other-${i}`)
  }
  const list = JSON.parse(await f.read('archives'))
  assert.equal(list.more, true)
  assert.equal(list.archives.length, 20)
  assert.equal(JSON.parse(await f.read('archives', undefined, 2)).archives[0].sessionId, 'A')
})

test('revocation during an observation discards the response and releases its lease', async () => {
  for (const revoke of [f => f.controller.abort(), f => { f.state.settings.enabled = false },
    f => { f.registry.archivedSessionIds = [] }, f => f.agents.clear()]) {
    const f = fixture()
    f.registry.archivedSessionIds.push('A')
    const pending = f.read('archive', 'A')
    revoke(f)
    await assert.rejects(pending)
    assert.deepEqual(f.released, ['A'])
  }
})

test('archive is once-only and never forces activity to stop', async () => {
  const f = fixture()
  assert.match(await f.archive(), /可在归档中恢复/)
  await f.archive()
  assert.deepEqual(f.archives, [['A']])
  assert.deepEqual(f.released, ['A'])
  assert.match(await f.read('archive', 'A'), /old question/)
})

test('skip unsafe, changed, busy or ambiguous predecessors', async () => {
  for (const change of [
    f => { f.state.previous = null }, f => { f.state.previous.id = 'B' }, f => { f.state.previous.id = 'C' },
    f => { f.state.settings.trigger = 'compact' }, f => { f.state.settings.autoArchive = false },
    f => { f.state.previous.workspaceId = 'foreign' }, f => f.registry.pinnedSessionIds.push('A'),
    f => f.events.push(user('later activity')), f => f.agents.set('A', { status: 'running' }),
    f => f.agents.set('A', { status: 'idle', session: { seq: f.events.length }, inbox: { nextStep: [1], nextTurn: [] } }),
    f => { f.headers[0].origin = 'subagent' }, f => f.controller.abort(),
  ]) {
    const f = fixture(); change(f)
    await f.archive()
    assert.deepEqual(f.archives, [])
    assert.deepEqual(f.opened, f.released)
  }
  const f = fixture()
  f.registry.archiveSession = async () => { throw new Error('active') }
  assert.match(await f.archive(), /续接不受影响/)
})
