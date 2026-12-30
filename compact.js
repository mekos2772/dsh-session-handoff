import { LIMIT, due, isChild } from './policy.js'

export const UNAVAILABLE = '压缩服务不可用，请检查 DSH 的 compaction-basic 插件；未改用交接。'
const BACKOFF = 12

export function backend(ctx, agent) {
  return ctx.agentPresets.serviceFor?.(agent, 'compaction') ?? ctx.get('compaction')
}

// Surface order, not numeric seq order, defines a range after a previous replacement.
// Leave the most recent assistant step, unread tool results and unanswered input intact.
export async function answeredRange(session, pairing) {
  const generation = session.surface.replaceGeneration
  const nodes = [...session.surface.nodes]
  const events = await session.readEvents()
  if (generation !== session.surface.replaceGeneration || session.surface.nodes.length !== nodes.length) return null
  const start = nodes[events[nodes[0]]?.type === 'system/message' ? 1 : 0]
  if (start === undefined || !pairing.toolPairingBalancedBefore(session, start)) return null
  const last = nodes.findLastIndex(seq => events[seq].type === 'assistant/message' && session.deriveEventMessage(events[seq]) !== null)
  for (let i = last - 1; i >= 0; --i) {
    const end = nodes[i]
    const event = events[end]
    if ((event.type === 'tool/result' || (event.type === 'assistant/message' && session.deriveEventMessage(event) !== null)) &&
        pairing.toolPairingBalancedAfter(session, end)) return { start, end }
  }
  return null
}

export function installCompaction(ctx, stateOf, pressureOf, pairing) {
  const running = new Map()
  const attempts = new WeakMap()
  const rearmed = new WeakMap()
  function reset(agent) {
    running.get(agent)?.abort()
    attempts.delete(agent)
  }
  ctx.on('agent/disposed', ({ agent }) => reset(agent))
  ctx.effect(() => () => { for (const agent of running.keys()) reset(agent) }, 'session-handoff: abort summaries')

  async function consider(agent, signal) {
    const { session } = agent
    if (signal.aborted || running.has(agent) || isChild(session) || session.header.origin === 'side' || ctx.agents.get(agent.id) !== agent) return
    const state = stateOf(session)
    const { count, compactAt, failedAt, settings } = state
    if (!settings.enabled || settings.trigger !== 'compact' || state.pending) return
    const high = due(0, pressureOf(session))
    if (!high) rearmed.set(agent, compactAt)
    // High pressure that survives a checkpoint must fall before firing again.
    const pressureDue = high && (compactAt === null || rearmed.get(agent) === compactAt)
    if (!pressureDue && count + 1 < (compactAt ?? 0) + LIMIT) return
    const last = attempts.get(agent)
    if ((failedAt !== null && count < failedAt + BACKOFF) || (last?.compactAt === compactAt && count < last.retryAt)) return
    const stop = new AbortController()
    const abort = AbortSignal.any([signal, stop.signal])
    running.set(agent, stop)
    try {
      const service = backend(ctx, agent)
      if (!service?.compactRegion) {
        attempts.set(agent, { compactAt, retryAt: count + 1, text: UNAVAILABLE })
        return
      }
      const range = await answeredRange(session, pairing)
      const current = stateOf(session)
      if (abort.aborted || current.pending || current.lastChange !== state.lastChange || current.compactAt !== compactAt) return
      if (!range) {
        attempts.set(agent, { compactAt, retryAt: count + 1, text: '没有安全可压缩的历史，等待更多步骤。' })
        return
      }
      await service.compactRegion(range.start, range.end, agent, abort)
      if (stateOf(session).compactAt === compactAt) throw new Error('missing-checkpoint')
      attempts.delete(agent)
    } catch {
      if (stop.signal.aborted) return
      const text = `压缩${signal.aborted ? '已取消' : '未成功'}，至少间隔 ${BACKOFF} 步再试，不自动交接。`
      attempts.set(agent, { compactAt, text, retryAt: count + BACKOFF })
      if (!signal.aborted) ctx.logger.warn(text)
    } finally {
      running.delete(agent)
    }
  }
  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    // Run inside the open turn, before DSH projects runtime context onto the new surface.
    await consider(agent, signal)
    return next()
  })
  function status(agent) {
    if (!backend(ctx, agent)?.compactRegion) return UNAVAILABLE
    if (running.has(agent)) return '正在压缩当前会话…'
    const { compactAt, failedAt } = stateOf(agent.session)
    const last = attempts.get(agent)
    if (last?.compactAt === compactAt) return last.text
    if (failedAt !== null) return '上次压缩未成功。'
    return `下次步数阈值：第 ${(compactAt ?? 0) + LIMIT} 步。`
  }
  return { reset, status }
}
