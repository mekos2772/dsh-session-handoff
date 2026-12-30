import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { due, isChild } from './policy.js'
import { archiveOlder } from './history.js'

export const RESUME = '请阅读项目根目录的 HANDOFF.md，核对当前代码与进度后继续未完成任务。'
const FILE = 'HANDOFF.md'
const MAX_SIZE = 64 * 1024

// Only a successful DSH mutation in this Agent can arm a launch. Never trust
// a filename mentioned in text, an old file, or another session’s write.
function mutations(exec, result) {
  if (result.isError || exec.signal.aborted) return []
  const value = result.value
  if (exec.name === 'write' || exec.name === 'edit') return [value]
  if (exec.name !== 'apply_patch' || value?.cancelled) return []
  return (value?.operations ?? []).flatMap(op => op.status === 'completed' ? op.changes ?? [] : [])
}

function validNote(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_SIZE) return false
  if (!/^#\s+.*(?:任务交接|HANDOFF)/imu.test(text)) return false
  const sections = text.split(/^##\s+/mu).slice(1)
  return [1, 2, 3, 4, 5].every(n => sections.some(s => s.startsWith(String(n)) && /\n\s*[^\s#]/u.test(s)))
}

function idle(agent) {
  return agent.status === 'idle' && !agent.inbox.nextTurn.length && !agent.inbox.nextStep.length
}

// Initialize only the fresh target created by this launch, never by title or prompt text.
async function launch(ctx, source, receipt, signal, initialize) {
  const { session } = source
  const workspace = ctx.workspaceRegistry.resolveBySession(source.id)
  const check = () => {
    signal.throwIfAborted()
    if (!workspace || ctx.agents.get(source.id) !== source || !idle(source) ||
        ctx.workspaceRegistry.resolveBySession(source.id)?.id !== workspace.id ||
        ctx.workingDirectory.host(session) || ctx.workingDirectory.get(session) !== receipt.cwd ||
        ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId) !== receipt.cwd) {
      throw new Error('workspace-changed')
    }
  }
  check()
  const file = join(receipt.cwd, FILE)
  const info = await ctx.fs.lstat(file, {}, signal)
  if (info?.type !== 'file' || info.size > MAX_SIZE) throw new Error('invalid-file')
  const target = await ctx.fs.resolve(file, { signal })
  if (ctx.fs.processPath(target) !== file || await ctx.fs.readText(target, signal) !== receipt.text) {
    throw new Error('stale-file')
  }
  const permission = ctx.permissionPresets.current(session)
  if (permission === 'custom') throw new Error('custom-permission')
  const model = source.model.current()
  if (!model) throw new Error('unknown-route')
  const preset = ctx.agentPresets.presetForSession(session)
  check()
  const { sessionId } = await ctx.sessionController.create({
    workspaceId: workspace.id, ...(preset ? { agentPreset: preset } : {}),
  })
  check()
  const next = ctx.agents.get(sessionId)
  if (!next || next === source || !idle(next) || ctx.workingDirectory.host(next.session) ||
      ctx.workingDirectory.get(next.session) !== receipt.cwd ||
      ctx.agentPresets.presetForSession(next.session) !== preset) {
    throw new Error('target-mismatch')
  }
  const targetPermission = ctx.permissionPresets.current(next.session)
  if (targetPermission !== permission &&
      !(permission === 'danger-full-access' && targetPermission === 'workspace-write')) {
    throw new Error('permission-mismatch')
  }
  // Agent.model.select is local; sessionController.selectModel would change the profile default.
  next.model.select(model)
  ctx.sessionTitle.rename(next.session, `自动续接 · ${new Date().toLocaleString('zh-CN', { hour12: false })}`)
  const fresh = await ctx.fs.lstat(file, {}, signal)
  check()
  if (fresh?.type !== 'file' || fresh.version !== info.version || !idle(next) ||
      ctx.permissionPresets.current(next.session) !== targetPermission || ctx.permissionPresets.current(session) !== permission) {
    throw new Error('changed-before-send')
  }
  const rollback = initialize(next, { id: source.id, workspaceId: workspace.id, end: session.seq })
  let accepted = false
  try {
    check()
    const sent = await ctx.sessionController.prompt({
      sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text: RESUME }],
    }, signal)
    if (!sent.accepted) throw new Error('not-admitted')
    accepted = true
    return sessionId
  } finally {
    if (!accepted) rollback()
  }
}

export function installContinuation(ctx, stateOf, pressureOf, inherit) {
  const runs = new Map()
  const busy = new Set()
  function reset(agent) {
    runs.get(agent)?.controller?.abort()
    runs.delete(agent)
  }
  ctx.effect(() => () => {
    for (const agent of runs.keys()) reset(agent)
  }, 'session-handoff: cancel pending launches')
  ctx.on('agent/disposed', ({ agent }) => { reset(agent) })

  ctx.on('tools/result', (exec, result) => {
    const agent = exec.agent
    if (!agent || !['write', 'edit', 'apply_patch'].includes(exec.name)) return
    const { session } = agent
    if (session.header.origin === 'side' || isChild(session)) return
    const state = stateOf(session)
    if (!state.settings.enabled || state.settings.trigger === 'compact' || !due(state.count, pressureOf(session)) || ctx.workingDirectory.host(session)) return
    const cwd = ctx.workingDirectory.get(session)
    const prior = runs.get(agent)
    if (prior?.started) return
    for (const change of mutations(exec, result)) {
      if (!change?.path || resolve(cwd, change.path) !== join(cwd, FILE)) continue
      if (validNote(change.after)) {
        runs.set(agent, { receipt: { cwd, text: change.after } })
      } else {
        reset(agent)
      }
    }
  })

  // A committed successful turn and an empty inbox are both required. A stop,
  // an error or queued work invalidates the receipt rather than racing the user.
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/end' && event.type !== 'turn/start') return
    const agent = ctx.agents.get(session.id)
    const run = runs.get(agent)
    if (!run) return
    if (run.started) {
      if (event.type === 'turn/start') delete run.target
      return
    }
    if (event.type === 'turn/end' && event.data.reason.kind === 'completed') run.completed = true
    else reset(agent)
  })
  ctx.on('agent/status', ({ agent, status }) => {
    const run = runs.get(agent)
    if (!run || run.started) return
    const { settings } = stateOf(agent.session)
    if (status !== 'idle' || !run.completed || !idle(agent) || !settings.enabled || settings.trigger === 'compact') {
      reset(agent)
      return
    }
    const { receipt } = run
    run.started = true
    delete run.receipt
    if (busy.has(receipt.cwd)) { run.status = '已有会话正在交接，请手动核对。'; return }
    busy.add(receipt.cwd)
    run.controller = new AbortController()
    run.status = '正在核对交接单。'
    // The idle notification can reach the UI before create/prompt finishes.
    // Share this exact launch, not a guess based on a title or sidebar order.
    run.target = ctx.agents.withoutInitiator(() => launch(ctx, agent, receipt, run.controller.signal, (next, previous) => {
      const { settings, pending } = stateOf(agent.session)
      if (!settings.enabled || settings.trigger === 'compact' || pending) throw new Error('source-changed')
      return inherit(next, settings.mode, previous, settings.autoArchive)
    }))
      .then(async sessionId => {
        run.status = '已发送接棒指令。若未自动打开，请在侧栏查看「自动续接」会话。'
        run.status += await archiveOlder(ctx, agent, sessionId, stateOf, run.controller.signal)
        return sessionId
      })
      .catch(() => {
        run.status = '未确认自动启动。请检查工作区中的续接会话、权限及交接单，必要时手动续接。'
        if (!run.controller.signal.aborted) ctx.logger.warn(run.status)
        return null
      })
      .finally(() => { busy.delete(receipt.cwd) })
  })

  async function target(agent) {
    const run = runs.get(agent)
    if (!run?.target) return null
    const id = await run.target
    return runs.get(agent) === run && run.target && idle(agent) ? id : null
  }
  return { reset, target, status: agent => runs.get(agent)?.status }
}
