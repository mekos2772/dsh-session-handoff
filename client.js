window.__ModuleLoader__.load({
  id: '@local/dsh-session-handoff',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const ns = 'session-handoff-switch'
    const strings = {
      zh: {
        label: '自动交接', name: '自动交接', paused: '交接已暂停', resume: '项目已完成，点击重新开启自动交接。',
        continuous: '无限交接', project: '项目完成暂停', shortContinuous: '无限', shortProject: '完成暂停',
        toProject: '当前：无限交接。完成后保持开启，不空转。点击切换到「项目完成暂停」。',
        toContinuous: '当前：项目完成暂停。第 41 步起，主 AI 确认项目完成后暂停。点击切换到「无限交接」。',
        off: '点击开启自动交接。右侧可选择模式，切换模式不会开启交接。',
        on: '续接会话继承此开关和模式。点击关闭；未跳转可查看侧栏或 /handoff-skill status。',
        confirm: '开启自动交接？', cancel: '取消', enable: '开启',
        info: '第 78 步或约 180K tokens 时，若仍有工作，助手会写入或覆盖项目根目录的 HANDOFF.md。自动新开的会话继承此设置，会继续消耗模型用量。',
        continuousInfo: '无限交接：项目完成后保持开启，没有剩余工作不会新开会话。',
        projectInfo: '项目完成暂停：主 AI 确认整个项目完成后暂停。若前 40 步内完成，请手动关闭。',
        limit: '你随时可以操作。主 AI 从每个会话第 41 步起才可更改设置，子代理不能更改。',
        busy: '正在更新…', denied: '当前会话不能执行命令', failed: '更新失败',
        missing: '命令未就绪', connection: '连接失败', check: '请查看 /handoff-skill status 核对状态后重试。',
      },
      en: {
        label: 'Auto handoff', name: 'Auto handoff', paused: 'Handoff paused', resume: 'Project complete. Click to resume auto handoff.',
        continuous: 'Continuous', project: 'Pause on finish', shortContinuous: 'Continuous', shortProject: 'Pause',
        toProject: 'Continuous: stays on without starting idle sessions. Switch to pause on finish.',
        toContinuous: 'Pause on finish: the main AI can pause when finished from step 41. Switch to continuous.',
        off: 'Enable auto handoff. Selecting a mode alone does not enable it.',
        on: 'Continuations inherit this switch and mode. Click to disable. Check the sidebar or /handoff-skill status if navigation fails.',
        confirm: 'Enable auto handoff?', cancel: 'Cancel', enable: 'Enable',
        info: 'At step 78 or about 180K tokens, if work remains, the assistant writes or replaces HANDOFF.md in the project root. New continuations inherit these settings and use additional model calls.',
        continuousInfo: 'Continuous: stays on when finished, without starting a session if no work remains.',
        projectInfo: 'Pause on finish: the main AI pauses when the project is complete. For completion before step 41, turn off manually.',
        limit: 'You can always change settings. The main AI can do so from step 41 in each session. Subagents cannot.',
        busy: 'Updating…', denied: 'Session commands unavailable', failed: 'Update failed',
        missing: 'Command unavailable', connection: 'Connection failed', check: 'Check /handoff-skill status before retrying.',
      },
    }
    const css = `
      .dsh-handoff-controls { display:inline-flex; align-items:center; white-space:nowrap }
      .dsh-handoff-controls .dsh-handoff-mode { font-size:12px; gap:4px }
      .dsh-handoff-mode::before { content:""; width:1px; height:12px; margin-inline-end:2px;
        background:var(--dsw-alias-border-l2) }
      .dsh-handoff-short { display:none }
      @media (max-width: 900px) {
        .dsh-handoff-full { display:none }
        .dsh-handoff-short { display:inline }
      }
      .dsh-handoff-toggle { display:inline-flex; align-items:center; justify-content:center; gap:5px;
        height:28px; padding:0 6px; margin:0; border:0; border-radius:8px; white-space:nowrap;
        background:transparent; font:inherit; font-size:13px; color:var(--dsw-alias-label-secondary); cursor:pointer }
      .dsh-handoff-toggle:hover:not(:disabled) { background:color-mix(in srgb,currentColor 8%,transparent) }
      .dsh-handoff-toggle:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:-1px }
      .dsh-handoff-toggle:disabled { cursor:default; opacity:.6 }
      .dsh-handoff-toggle[aria-checked=true] { color:var(--dsw-alias-brand-primary) }
      .dsh-handoff-track { display:flex; align-items:center; box-sizing:border-box; width:23px; height:14px;
        padding:2px; border-radius:8px; background:color-mix(in srgb,currentColor 65%,transparent) }
      .dsh-handoff-track::after { content:""; display:block; width:10px; height:10px; border-radius:50%;
        background:var(--dsw-alias-bg-base) }
      .dsh-handoff-toggle[aria-checked=true] .dsh-handoff-track { background:currentColor }
      .dsh-handoff-toggle[aria-checked=true] .dsh-handoff-track::after { transform:translateX(9px) }
      .dsh-handoff-error { color:var(--dsw-alias-state-error-primary); font-size:12px; font-weight:500 }
      .dsh-handoff-confirm { width:min(360px,85vw); padding:20px; margin:auto; border-radius:16px;
        border:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-primary);
        background:var(--dsw-alias-bg-layer-1); font:inherit; font-size:14px; white-space:normal; text-align:left }
      .dsh-handoff-confirm::backdrop { background:var(--dsw-alias-bg-overlay) }
      .dsh-handoff-confirm p { margin:10px 0 18px; line-height:1.6; color:var(--dsw-alias-label-secondary) }
      .dsh-handoff-confirm footer { display:flex; justify-content:flex-end; gap:8px }
      .dsh-handoff-confirm button { font:inherit; padding:6px 14px; border-radius:9px; cursor:pointer;
        border:1px solid var(--dsw-alias-border-l2); background:transparent; color:inherit }
      .dsh-handoff-confirm button:last-child { background:var(--dsw-alias-brand-primary); color:var(--dsw-alias-bg-base) }
      @media (prefers-reduced-motion:no-preference) { .dsh-handoff-track::after { transition:transform .12s } }
    `

    function watchHandoffs(ctx) {
      if (ctx.connection.interactions !== 'answer') return
      let last
      function viewing(id) {
        const session = ctx.sessions.binding(id)?.session
        return session?.projections.faceOf('sessionHandoffSettings').getSnapshot()?.enabled === true &&
          ctx.sessions.retainInfo(id).getSnapshot().retainedBy.mainView > 0 &&
          ctx.layout.panelInfo.getSnapshot().activePanelId === null
      }

      async function follow(id, controller) {
        const { signal } = controller
        // Leaving and coming back before the response also cancels navigation.
        const cancelIfAway = () => { if (!viewing(id)) controller.abort() }
        const offSession = ctx.sessions.retainInfo(id).subscribe(cancelIfAway)
        const offPanel = ctx.layout.panelInfo.subscribe(cancelIfAway)
        try {
          const response = await fetch(`api/session-handoff/target?source=${encodeURIComponent(id)}`, { signal })
          if (!response.ok) return
          const { target } = await response.json()
          if (!signal.aborted && typeof target === 'string' && target && target !== id && viewing(id)) {
            ctx.uiWorkspace.openSession(target)
          }
        } catch (error) {
          if (!signal.aborted) console.warn('session-handoff: could not open continuation', error)
        } finally {
          offPanel()
          offSession()
        }
      }

      // Only follow a live idle transition, never a remount or duplicate idle.
      ctx.effect(() => () => last?.controller.abort(), 'session-handoff: cancel navigation')
      ctx.remote.$on('api-session/status', (id, running) => {
        if (running) {
          if (last?.id === id) {
            last.controller.abort()
            last = undefined
          }
          return
        }
        if (last?.id === id || !viewing(id)) return
        last?.controller.abort()
        last = { id, controller: new AbortController() }
        void follow(id, last.controller)
      })
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands', 'connection', 'sessions', 'layout', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(ns, strings), 'session-handoff: translations')
        watchHandoffs(ctx)
        async function sendAction(sessionId, action) {
          // Desktop RPC wraps CommandExecution in { ok, value } (unlike the Host API).
          const response = await ctx.remote.commands.execute(sessionId, `/handoff-skill ${action}`, [])
          if (!response.ok) return 'connection'
          if (response.value === undefined) return 'missing'
          return response.value.result.kind === 'success' ? null : 'failed'
        }
        function Toggle({ sessionId, useSession, useProjection, useAccess, useDocumentPortal, t, sendAction }) {
          const child = useSession(snapshot => snapshot.subagent != null)
          const settings = useProjection('sessionHandoffSettings')
          const enabled = settings?.enabled === true
          const project = settings?.mode !== 'continuous'
          const allowed = useAccess('commands/execute')
          const [busy, setBusy] = React.useState(false)
          const [failure, setFailure] = React.useState('')
          const dialog = React.useRef(null)
          const Portal = useDocumentPortal()
          const heading = React.useId()
          const errorId = React.useId()
          if (child) return null // Child policy is controlled by its live root.
          async function change(action) {
            if (busy || !allowed) return
            setBusy(true)
            setFailure('')
            try {
              const errorKey = await sendAction(sessionId, action)
              if (errorKey) setFailure(t(errorKey))
            } catch (error) {
              console.warn('session-handoff: command failed', error)
              setFailure(t('connection'))
            } finally {
              setBusy(false)
            }
          }
          const reason = !allowed ? t('denied') : busy ? t('busy') : failure && `${failure} · ${t('check')}`
          const tip = reason || t(enabled ? 'on' : settings?.paused ? 'resume' : 'off')
          const modeTip = t(project ? 'toContinuous' : 'toProject')
          return h('span', { className: 'dsh-handoff-controls' }, h('style', null, css),
            h('button', {
              type: 'button', role: 'switch', className: 'dsh-handoff-toggle',
              'aria-label': t(settings?.paused ? 'paused' : 'name'), 'aria-checked': enabled, 'aria-busy': busy,
              'aria-describedby': failure ? errorId : undefined,
              title: tip, disabled: !allowed || busy, 'aria-haspopup': enabled ? undefined : 'dialog',
              onClick: () => enabled ? change('off') : dialog.current.showModal(),
            }, h('span', { className: 'dsh-handoff-track', 'aria-hidden': true }),
            t(settings?.paused ? 'paused' : 'label')),
            h('button', {
              type: 'button', className: 'dsh-handoff-toggle dsh-handoff-mode', disabled: !allowed || busy,
              title: reason || modeTip, 'aria-label': modeTip, 'aria-busy': busy,
              'aria-describedby': failure ? errorId : undefined,
              onClick: () => change(project ? 'continuous' : 'project'),
            }, h('span', { className: 'dsh-handoff-full' }, t(project ? 'project' : 'continuous')),
            h('span', { className: 'dsh-handoff-short' }, t(project ? 'shortProject' : 'shortContinuous')),
            h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
              strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
            h('path', { d: 'M2 5h12l-3-3M14 11H2l3 3' }))),
            failure && h('span', { className: 'dsh-handoff-error', role: 'alert', id: errorId, title: reason }, failure),
            !enabled && h(Portal, null, h('dialog', { ref: dialog, className: 'dsh-handoff-confirm', 'aria-labelledby': heading },
              h('strong', { id: heading }, t('confirm')), h('p', null, t(project ? 'projectInfo' : 'continuousInfo')),
              h('p', null, t('info')), h('p', null, t('limit')),
              h('footer', null,
                h('button', { type: 'button', onClick: () => dialog.current.close() }, t('cancel')),
                h('button', { type: 'button', onClick: () => { dialog.current.close(); change('on') } }, t('enable')),
              ),
            )))
        }
        const name = 'conversation.input.left'
        ctx.slots.inject(name, () => ctx.slots.register({
          name, id: ns, order: -100, label: () => ctx.locale.bind(ns)('label'), locale: ns,
        }, props => h(Toggle, { ...props, sendAction, key: props.sessionId })))
      },
    }
  },
})
