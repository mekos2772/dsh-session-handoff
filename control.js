import { randomUUID } from 'node:crypto'
import { ACTIONS, AI, AI_START, COMMAND, RELAY, isChild, transition } from './policy.js'
import { backend, UNAVAILABLE } from './compact.js'
import { READS, readHistory } from './history.js'

function describe({ enabled, mode, paused, trigger, autoArchive }, count) {
  const label = mode === 'project' ? '项目完成暂停' : '保持开启'
  const status = paused ? 'PAUSED（项目已完成）' : enabled ? 'ON' : 'OFF'
  const action = trigger === 'compact' ? '自动压缩' : `自动交接 · 隔代归档${autoArchive ? '开' : '关'}`
  return `session-handoff: ${status} · ${label} · 第 ${count} 步 · ${action}`
}

// Unlike commands.execute (always attributed to a user), these are plugin-issued
// commands. Commit both log-only events together, with their own producer kind.
function record(session, action, source, text, metadata = {}) {
  const commandId = randomUUID()
  session.append([
    ['command/run', { commandId, name: COMMAND, args: ` ${action}`, source: { kind: source, ...metadata } }],
    ['command/done', { commandId, kind: 'success', text }],
  ])
  return commandId
}

export function controls(ctx, stateOf, statusOf) {
  function operate(agent, action, source, args = {}, signal) {
    if (!agent || ctx.agents.get(agent.id) !== agent || isChild(agent.session) || agent.session.header.origin === 'side') {
      throw new Error('仅当前主会话可控制自动交接。')
    }
    const state = stateOf(agent.session)
    if (action === 'status') return [describe(state.settings, state.count), statusOf(agent),
      state.previous && '可用 previous 阅读上一段对话。'].filter(Boolean).join('\n')
    if (READS.includes(action)) return readHistory(ctx, agent, stateOf, { ...args, action }, signal)
    if (source === AI) {
      if (state.count < AI_START) throw new Error(`第 ${AI_START} 步起 AI 才能更改自动交接，当前第 ${state.count} 步。`)
      if (state.pending) throw new Error('用户操作正在进行，请稍后检查状态。')
    }
    const next = transition(state.settings, action, source)
    if (!next && action !== 'complete') throw new Error(`/handoff-skill status | ${[...ACTIONS, ...READS].join(' | ')}`)
    if (!next) throw new Error('仅在已开启「项目完成暂停」模式时可确认完成。')
    if (next.enabled && next.trigger === 'compact' && !backend(ctx, agent)?.compactRegion) throw new Error(UNAVAILABLE)
    const text = describe(next, state.count)
    // The command registry commits human actions once its handler succeeds.
    if (source === AI) record(agent.session, action, AI, text)
    return text
  }

  function inherit(next, mode, previous, autoArchive = false) {
    const { session } = next
    const state = stateOf(session)
    if (isChild(session) || session.header.origin === 'side' || state.start || state.count || state.lastChange || state.pending) {
      throw new Error('target-not-fresh')
    }
    const settings = transition(state.settings, mode, RELAY)
    if (!settings?.enabled) throw new Error('invalid-mode')
    const id = record(session, mode, RELAY, `自动续接 · ${describe({ ...settings, autoArchive }, 0)}`, { previous, autoArchive })
    // If prompt admission fails, undo only our own still-untouched initialization.
    return () => {
      const current = stateOf(session)
      if (current.lastChange === id && !current.pending && !current.count) {
        record(session, 'reset', RELAY, '接棒未启动，已撤回自动交接。')
      } else if (current.previous?.id === previous.id) {
        // Keep a concurrent human edit, not a link to a handoff that never started.
        record(session, 'unlink', RELAY, '接棒未启动，已撤回上段对话关联。')
      }
    }
  }

  const tool = {
    name: 'session_handoff',
    description: '查看会话策略，开启后可自主选读同工作区历史。仅主 AI 第 41 步起可按用户要求更改设置；整个项目验收后仅项目模式可 complete 暂停。',
    parameters: {
      action: { type: 'string', enum: ['status', ...ACTIONS, ...READS], required: true,
        description: 'compact 压缩 / handoff 交接；continuous 持续 / project 完成暂停；archive-on/off 隔代归档。previous 上段，archives 归档列表，archive 读指定归档。' },
      sessionId: { type: 'string', description: 'archive 使用 archives 返回的会话 ID。' },
      page: { type: 'number', description: '历史页码，从 1（最新）向前翻。' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute({ action, ...args }, { agent, signal }) {
      signal.throwIfAborted()
      return operate(agent, action, AI, args, signal)
    },
  }
  return { operate, inherit, tool }
}
