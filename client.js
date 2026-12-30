window.__ModuleLoader__.load({
  id: '@local/dsh-session-handoff',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const ns = 'session-handoff-switch'
    const strings = {
      zh: {
        label: '自动交接', compact: '自动压缩', paused: '已暂停', resume: '项目已完成，点击重新开启。',
        modal: '会话设置', choose: '达到阈值时', finish: '项目完成后', continuous: '保持开启', project: '完成暂停',
        settings: '设置', off: '选择压缩或交接并开启', on: '关闭自动处理及 AI 历史读取',
        saveOnly: '仅保存，不开启',
        cancel: '取消', enable: '开启', save: '保存', threshold: '每 78 步或约 180K tokens，以先到者为准。两种动作都可能增加模型用量。',
        handoffInfo: '工作未完成时，助手会写入或覆盖根目录 HANDOFF.md。验证后自动在新会话继续，继承这些设置。',
        compactInfo: '留在当前会话，用 DSH 压缩较早的内容。摘要可能遗漏细节，不重置额度，失败不会改为交接。',
        archive: '续接成功后自动归档上上段对话', archiveInfo: '例如 A → B → C，只归档 A，保留 B，可恢复。',
        history: '开启后，主 AI 可以自主选读上一段及本工作区归档的聊天正文，不会自动加载全文。',
        limit: '主 AI 从第 41 步起可确认项目完成并暂停；此前完成请手动关闭。',
        busy: '正在更新…', denied: '当前会话不能执行命令', failed: '更新失败', unavailable: '压缩服务不可用。请检查 DSH 的 compaction-basic 插件，或选择交接。',
        missing: '命令未就绪', connection: '连接失败', check: '请查看 /handoff-skill status 核对状态后重试。',
      },
      en: {
        label: 'Auto handoff', compact: 'Auto compact', paused: 'Paused', resume: 'Project complete. Click to resume.',
        modal: 'Session settings', choose: 'At the threshold', finish: 'On completion', continuous: 'Stay on', project: 'Pause',
        settings: 'Settings', off: 'Choose an action and enable it', on: 'Disable automation and AI access to history',
        saveOnly: 'Save without enabling',
        cancel: 'Cancel', enable: 'Enable', save: 'Save', threshold: 'Every 78 steps or about 180K tokens, whichever comes first. Both actions can use extra model calls.',
        handoffInfo: 'For unfinished work the assistant writes or replaces HANDOFF.md in the project root. After verification, a new session continues with these settings.',
        compactInfo: 'Summarize older context in this session. Details can be lost. This does not reset quotas or fall back to a handoff.',
        archive: 'Auto-archive two sessions back after handoff', archiveInfo: 'A → B → C archives only A. B stays visible. You can restore A.',
        history: 'When enabled, the main AI may choose to read chat text from the previous session and workspace archives. History is not loaded automatically.',
        limit: 'The main AI can confirm completion and pause from step 41. Turn off manually for earlier finishes.',
        busy: 'Updating…', denied: 'Session commands unavailable', failed: 'Update failed', unavailable: 'Compaction unavailable. Check the DSH compaction-basic plugin or choose handoff.',
        missing: 'Command unavailable', connection: 'Connection failed', check: 'Check /handoff-skill status before retrying.',
      },
    }
    const css = `
      .dsh-handoff-controls { display:inline-flex; align-items:center; white-space:nowrap }
      .dsh-handoff-controls .dsh-handoff-mode { font-size:12px; gap:4px }
      .dsh-handoff-mode::before { content:""; width:1px; height:12px; margin-inline-end:2px;
        background:var(--dsw-alias-border-l2) }
      @media (max-width: 900px) {
        .dsh-handoff-full { display:none }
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
      .dsh-handoff-confirm { box-sizing:border-box; width:min(440px,92vw); max-height:88vh; overflow:auto; padding:20px; margin:auto; border-radius:16px;
        border:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-primary);
        background:var(--dsw-alias-bg-layer-1); font:inherit; font-size:14px; white-space:normal; text-align:left }
      .dsh-handoff-confirm::backdrop { background:var(--dsw-alias-bg-overlay) }
      .dsh-handoff-confirm p { margin:6px 0 12px; line-height:1.5; font-size:13px; color:var(--dsw-alias-label-secondary) }
      .dsh-handoff-confirm fieldset { border:0; margin:0; padding:0; min-width:0 }
      .dsh-handoff-confirm legend { font-weight:500; padding:0 }
      .dsh-handoff-confirm label { display:inline-flex; align-items:center; gap:5px; margin:6px 14px 4px 0; cursor:pointer }
      .dsh-handoff-confirm input { margin:0; accent-color:var(--dsw-alias-brand-primary) }
      .dsh-handoff-confirm footer { margin-top:14px }
      .dsh-handoff-confirm button:disabled { opacity:.6; cursor:default }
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
        const settings = session?.projections.faceOf('sessionHandoffSettings').getSnapshot()
        return settings?.enabled === true && settings.trigger !== 'compact' &&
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
          if (response.value.result.kind === 'success') return null
          return response.value.result.text?.includes('compaction-basic') ? 'unavailable' : 'failed'
        }
        function Toggle({ sessionId, useSession, useProjection, useAccess, useDocumentPortal, t, sendAction }) {
          const child = useSession(snapshot => snapshot.subagent != null)
          const settings = useProjection('sessionHandoffSettings')
          const enabled = settings?.enabled === true
          const label = settings?.paused ? 'paused' : settings?.trigger === 'compact' ? 'compact' : 'label'
          const [draft, setDraft] = React.useState(null)
          const allowed = useAccess('commands/execute')
          const [busy, setBusy] = React.useState(false)
          const [failure, setFailure] = React.useState('')
          const dialog = React.useRef(null)
          const Portal = useDocumentPortal()
          const heading = React.useId()
          const errorId = React.useId()
          React.useLayoutEffect(() => {
            const el = dialog.current
            if (!draft || !el || el.open) return
            el.showModal()
            el.querySelector('input:checked')?.focus()
          }, [draft])
          if (child) return null // Child policy is controlled by its live root.
          function open(enable) {
            setFailure('')
            setDraft({ enable, trigger: settings?.trigger ?? 'handoff', mode: settings?.mode ?? 'project', autoArchive: !!settings?.autoArchive })
          }
          async function change(action) {
            if (busy || !allowed) return
            setBusy(true)
            setFailure('')
            try {
              const errorKey = await sendAction(sessionId, action)
              if (errorKey) setFailure(t(errorKey))
              else dialog.current?.close()
            } catch {
              setFailure(t('connection'))
            } finally {
              setBusy(false)
            }
          }
          function choice(key, value, caption) {
            return h('label', null, h('input', { type: 'radio', name: `${heading}-${key}`, checked: draft[key] === value,
              onChange: () => setDraft({ ...draft, [key]: value }) }), t(caption))
          }
          function save() {
            change(`setup ${draft.trigger} ${draft.mode} ${draft.autoArchive ? 'archive-on' : 'archive-off'}${draft.enable ? ' on' : ''}`)
          }
          const reason = !allowed ? t('denied') : busy ? t('busy') : failure && `${failure} · ${t('check')}`
          const tip = reason || t(enabled ? 'on' : settings?.paused ? 'resume' : 'off')
          const modeTip = `${t('modal')} · ${t(settings?.mode === 'continuous' ? 'continuous' : 'project')}`
          const error = failure && h('span', { className: 'dsh-handoff-error', role: 'alert', id: errorId, title: reason },
            draft ? `${failure} · ${t('check')}` : failure)
          const submit = draft?.enable ? 'enable' : enabled ? 'save' : 'saveOnly'
          return h('span', { className: 'dsh-handoff-controls' }, h('style', null, css),
            h('button', {
              type: 'button', role: 'switch', className: 'dsh-handoff-toggle',
              'aria-label': t(label), 'aria-checked': enabled, 'aria-busy': busy,
              'aria-describedby': failure ? errorId : undefined,
              title: tip, disabled: !allowed || busy, 'aria-haspopup': enabled ? undefined : 'dialog',
              onClick: () => enabled ? change('off') : open(true),
            }, h('span', { className: 'dsh-handoff-track', 'aria-hidden': true }), t(label)),
            h('button', {
              type: 'button', className: 'dsh-handoff-toggle dsh-handoff-mode', disabled: !allowed || busy,
              title: reason || modeTip, 'aria-label': modeTip, 'aria-haspopup': 'dialog', onClick: () => open(false),
            }, h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
              strokeWidth: 1.5, strokeLinecap: 'round', 'aria-hidden': true },
              h('path', { d: 'M2 5h3m4 0h5M2 11h6m4 0h2' }), h('circle', { cx: 7, cy: 5, r: 2 }), h('circle', { cx: 10, cy: 11, r: 2 })),
            h('span', { className: 'dsh-handoff-full' }, t('settings'))),
            !draft && error,
            h(Portal, null, h('dialog', { ref: dialog, className: 'dsh-handoff-confirm', 'aria-labelledby': heading,
              onCancel: event => { if (busy) event.preventDefault() },
              onClose: () => { setDraft(null); setFailure('') } },
              draft && h(React.Fragment, null,
                h('strong', { id: heading }, t('modal')), h('p', null, t('threshold')),
                h('fieldset', { disabled: busy }, h('legend', null, t('choose')),
                  choice('trigger', 'handoff', 'label'), choice('trigger', 'compact', 'compact')),
                h('p', null, t(draft.trigger === 'compact' ? 'compactInfo' : 'handoffInfo')),
                draft.trigger === 'handoff' && h(React.Fragment, null,
                  h('label', null, h('input', { type: 'checkbox', checked: draft.autoArchive, disabled: busy,
                    onChange: e => setDraft({ ...draft, autoArchive: e.target.checked }) }), t('archive')),
                  h('p', null, t('archiveInfo'))),
                h('fieldset', { disabled: busy }, h('legend', null, t('finish')),
                  choice('mode', 'project', 'project'), choice('mode', 'continuous', 'continuous')),
                draft.mode === 'project' && h('p', null, t('limit')), h('p', null, t('history')), error,
                h('footer', null,
                  h('button', { type: 'button', disabled: busy, onClick: () => dialog.current.close() }, t('cancel')),
                  h('button', { type: 'button', disabled: !allowed || busy, onClick: save }, t(busy ? 'busy' : submit))),
              ))))
        }
        const name = 'conversation.input.left'
        ctx.slots.inject(name, () => ctx.slots.register({
          name, id: ns, order: -100, label: () => ctx.locale.bind(ns)('label'), locale: ns,
        }, props => h(Toggle, { ...props, sendAction, key: props.sessionId })))
      },
    }
  },
})
