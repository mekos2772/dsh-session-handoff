import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { COMMAND, KEY, actionOf, childGuidance, childSkill, definition, guidance, isChild } from './policy.js'
import { installContinuation } from './continuation.js'
import { controls } from './control.js'
import { installCompaction } from './compact.js'
import { READS } from './history.js'

export const inject = [
  'tools', 'sessionQuery',
  'agents', 'commands', 'skills', 'sessionProjections', 'systemPrompt', 'workingDirectory',
  'workspaceRegistry', 'agentPresets', 'permissionPresets', 'sessionController', 'sessionTitle', 'fs', 'connection',
]

const markdown = readFileSync(new URL('./skills/session-handoff/SKILL.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
// Only the bundled skill uses this fixed, folded front matter.
const match = /^---\nname: (session-handoff)\ndescription: >\n((?:  .+\n)+)---\n([\s\S]+)$/u.exec(markdown)
if (!match) throw new Error('Invalid session-handoff skill metadata')
const skill = {
  name: match[1], description: match[2].trim().replace(/\n  /gu, ' '),
  content: match[3].trim(), source: 'runtime',
}

export async function apply(ctx) {
  // Use the Zod instance supplied with the running DSH, not a second bundled copy.
  const installation = process.env.DSH_INSTALL_DIR ?? (process.resourcesPath && join(process.resourcesPath, 'app.asar', 'dsh'))
  const sdk = createRequire(installation ? join(installation, 'package.json') : import.meta.url)
  const projection = await ctx.sessionProjections.register(definition(sdk('zod').z))
  const pressureOf = session => ctx.sessionProjections.getProjections(session, ['contextPressure']).values.contextPressure
  const stateOf = session => projection.stateOf(session)
  const compact = installCompaction(ctx, stateOf, pressureOf, sdk('@deepseek-ai/dsh-compaction'))
  const { operate, inherit, tool } = controls(ctx, stateOf, agent =>
    stateOf(agent.session).settings.trigger === 'compact' ? compact.status(agent) : continuation.status(agent))
  ctx.tools.register(sdk('@deepseek-ai/dsh-tools').defineTool(tool))
  const continuation = installContinuation(ctx, stateOf, pressureOf, inherit)
  const active = new Map()

  // Exact Connection routes are owner-only and disposed with this plugin.
  // Reading the result never starts a session or sends a second prompt.
  ctx.connection.fetch.register({
    path: '/api/session-handoff/target', methods: ['GET'], requestBody: 'buffered',
    async fetch(request) {
      const source = new URL(request.url).searchParams.get('source')
      const target = source ? await continuation.target(ctx.agents.get(source)) : null
      return Response.json({ target }, { headers: { 'Cache-Control': 'no-store' } })
    },
  })

  // Root ownership is published at subagent/start, after agent/created. A
  // resumed child can have a root even when its direct creator is gone.
  function childOwner(agent) {
    try {
      const root = ctx.get('subagents')?.rootOf(agent)
      if (root !== agent) return root
    } catch {
      // An unpublished or retiring child must not inherit another tree’s switch.
    }
  }

  function sync(agent) {
    const child = isChild(agent.session)
    const owner = child ? childOwner(agent) : agent
    const settings = owner && owner.session.header?.origin !== 'side' ? stateOf(owner.session).settings : null
    if (!settings?.enabled || settings.trigger !== 'handoff') continuation.reset(agent)
    if (!settings?.enabled || settings.trigger !== 'compact') compact.reset(agent)
    if (!settings?.enabled) {
      active.get(agent)?.()
      active.delete(agent)
    } else if (!active.has(agent)) {
      // The Agent owns the registration; the plugin also releases it on hot unload.
      const dispose = agent.ctx.effect(function* () {
        // The Agent scope does not inherit this plugin's service injection declarations.
        yield agent.ctx.get('skills').register(child ? childSkill : skill)
      }, 'session-handoff: scoped skill')
      active.set(agent, dispose)
    }
  }
  ctx.effect(() => () => {
    for (const dispose of active.values()) dispose()
    active.clear()
  }, 'session-handoff: release agent registrations')
  ctx.on('agent/created', ({ agent }) => { if (!isChild(agent.session)) sync(agent) })
  ctx.on('subagent/start', ({ id, local }) => {
    const agent = local && ctx.agents.get(id)
    if (agent && isChild(agent.session)) sync(agent)
  })
  ctx.on('agent/disposed', ({ agent }) => { active.delete(agent) })
  ctx.sessionProjections.onChanged((session, key) => {
    if (key !== KEY) return
    const agent = ctx.agents.get(session.id)
    if (agent?.session !== session || isChild(session)) return
    sync(agent)
    for (const member of ctx.agents.list()) {
      if (isChild(member.session)) sync(member)
    }
  })
  for (const agent of ctx.agents.list()) sync(agent)

  ctx.systemPrompt.section({
    name: 'session-handoff:policy', order: 120, interpolate: false,
    retirement: 'session-handoff 已关闭，此前该技能的规则和交接提醒不再适用。',
    text({ session }) {
      if (!session) return ''
      const state = stateOf(session)
      if (isChild(session)) {
        return active.has(ctx.agents.get(session.id)) ? childGuidance(state, pressureOf(session)) : ''
      }
      if (!state.settings.enabled || session.header?.origin === 'side') return ''
      return guidance(state, pressureOf(session))
    },
  })

  ctx.commands.register({
    name: COMMAND,
    description: '自动压缩、交接与历史 · Compaction, handoff and history',
    input: { hint: 'status | on | off | compact | handoff | continuous | project | complete | archive-on | archive-off | previous [page] | archives [page] | archive ID [page]' },
    async handler({ agent, rawInput, signal }) {
      const action = actionOf(rawInput) || 'status'
      if (isChild(agent.session)) {
        if (action && action !== 'status') return { kind: 'error', text: '子代理跟随主会话，请在主会话设置自动交接。' }
        return { kind: 'success', text: `session-handoff: ${active.has(agent) ? 'ON' : 'OFF'}（跟随主会话，仅汇报进度）` }
      }
      try {
        const [name, ...args] = (rawInput ?? '').trim().split(/\s+/u)
        const verb = actionOf(name)
        if (READS.includes(verb)) {
          const sessionId = verb === 'archive' ? args.shift() : undefined
          const page = args.length ? Number(args.shift()) : 1
          if (args.length) throw new Error('历史命令参数过多。')
          return { kind: 'success', text: await operate(agent, verb, 'user', { sessionId, page }, signal) }
        }
        return { kind: 'success', text: await operate(agent, action, 'user') }
      } catch (error) {
        return { kind: 'error', text: error.message }
      }
    },
  })
}
