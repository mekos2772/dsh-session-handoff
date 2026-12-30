import { randomUUID } from 'node:crypto'
import { ACTIONS, AI, AI_START, COMMAND, RELAY, isChild, transition } from './policy.js'

function describe({ enabled, mode, paused }, count) {
  const label = mode === 'project' ? '项目完成暂停' : '无限交接'
  const status = paused ? 'PAUSED（项目已完成）' : enabled ? 'ON' : 'OFF'
  return `session-handoff: ${status} · ${label} · 第 ${count} 步`
}

// Unlike commands.execute (always attributed to a user), these are plugin-issued
// commands. Commit both log-only events together, with their own producer kind.
function record(session, action, source, text) {
  const commandId = randomUUID()
  session.append([
    ['command/run', { commandId, name: COMMAND, args: ` ${action}`, source: { kind: source } }],
    ['command/done', { commandId, kind: 'success', text }],
  ])
  return commandId
}

export function controls(ctx, stateOf) {
  function operate(agent, action, source) {
    if (!agent || ctx.agents.get(agent.id) !== agent || isChild(agent.session) || agent.session.header.origin === 'side') {
      throw new Error('仅当前主会话可控制自动交接。')
    }
    const state = stateOf(agent.session)
    if (action === 'status') return describe(state.settings, state.count)
    if (source === AI) {
      if (state.count < AI_START) throw new Error(`第 ${AI_START} 步起 AI 才能更改自动交接，当前第 ${state.count} 步。`)
      if (state.pending) throw new Error('用户操作正在进行，请稍后检查状态。')
    }
    if (!ACTIONS.includes(action)) throw new Error('/handoff-skill on | off | continuous | project | complete | status')
    const next = transition(state.settings, action, source)
    if (!next) throw new Error('仅在已开启「项目完成暂停」模式时可确认完成。')
    const text = describe(next, state.count)
    // The command registry commits human actions once its handler succeeds.
    if (source === AI) record(agent.session, action, AI, text)
    return text
  }

  function inherit(next, mode) {
    const { session } = next
    const state = stateOf(session)
    if (isChild(session) || session.header.origin === 'side' || state.start || state.count || state.lastChange || state.pending) {
      throw new Error('target-not-fresh')
    }
    const settings = transition(state.settings, mode, RELAY)
    if (!settings?.enabled) throw new Error('invalid-mode')
    const id = record(session, mode, RELAY, `自动续接 · ${describe(settings, 0)}`)
    // If prompt admission fails, undo only our own still-untouched initialization.
    return () => {
      const current = stateOf(session)
      if (current.lastChange === id && !current.pending && !current.count) {
        record(session, 'reset', RELAY, '接棒未启动，已撤回自动交接。')
      }
    }
  }

  const tool = {
    name: 'session_handoff',
    description: '查看本会话自动交接。仅主 AI 第 41 步起可修改；按用户要求开关或切换模式，项目验收完成时仅在项目模式用 complete 暂停。',
    parameters: {
      action: { type: 'string', enum: ['status', ...ACTIONS], required: true,
        description: 'continuous 无限交接；project 项目完成暂停。选模式不改变开关。' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute({ action }, { agent, signal }) {
      signal.throwIfAborted()
      return operate(agent, action, AI)
    },
  }
  return { operate, inherit, tool }
}
