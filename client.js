window.__ModuleLoader__.load({
  id: 'dsh-cua-vm',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useState } = React
    const { Button } = require('@deepseek-ai/dsh-client-ui-primitives')

    let clientContext = null

    const CSS = `
.cvm-section { display:flex; flex-direction:column; gap:12px; max-width:760px; color:var(--dsw-alias-label-primary); }
.cvm-heading { margin:0; font-size:18px; font-weight:600; }
.cvm-intro { margin:0; font-size:13px; line-height:20px; color:var(--dsw-alias-label-tertiary); }
.cvm-card { border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md); padding:14px 16px; display:flex; flex-direction:column; gap:12px; background:var(--dsw-alias-bg-layer-1); }
.cvm-status-line { display:flex; align-items:flex-start; gap:10px; flex-wrap:wrap; }
.cvm-badge { flex:none; font-size:12px; font-weight:600; line-height:18px; padding:1px 8px; border-radius:999px; border:1px solid currentColor; }
.cvm-badge[data-tone="ok"] { color:var(--dsw-alias-state-success-primary); }
.cvm-badge[data-tone="warn"] { color:var(--dsw-alias-state-warn-label); }
.cvm-badge[data-tone="error"] { color:var(--dsw-alias-state-error-primary); }
.cvm-badge[data-tone="neutral"] { color:var(--dsw-alias-label-tertiary); }
.cvm-message { margin:0; padding-top:1px; font-size:13px; line-height:20px; color:var(--dsw-alias-label-secondary); }
.cvm-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:8px 18px; margin:0; }
.cvm-pair { display:flex; flex-direction:column; gap:1px; min-width:0; }
.cvm-pair dt { font-size:11px; line-height:16px; color:var(--dsw-alias-label-tertiary); }
.cvm-pair dd { margin:0; font-size:13px; line-height:20px; overflow-wrap:anywhere; }
.cvm-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.cvm-feedback { margin:0; font-size:12px; line-height:18px; }
.cvm-feedback[data-tone="error"] { color:var(--dsw-alias-state-error-primary); }
.cvm-feedback[data-tone="ok"] { color:var(--dsw-alias-state-success-primary); }
.cvm-notice { margin:0; border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-sm); padding:10px 12px; font-size:12px; line-height:19px; color:var(--dsw-alias-label-tertiary); background:var(--dsw-alias-bg-layer-2); }
.cvm-hint { margin:0; font-size:12px; line-height:19px; color:var(--dsw-alias-label-tertiary); }
.cvm-details summary { cursor:pointer; font-size:12px; color:var(--dsw-alias-label-tertiary); }
.cvm-details { margin-top:2px; }
.cvm-kv { margin:8px 0 0; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:11px; line-height:18px; white-space:pre-wrap; overflow-wrap:anywhere; color:var(--dsw-alias-label-tertiary); }
`

    const STATUS = {
      ready: { label: '已就绪', tone: 'ok' },
      'ready-off': { label: '已就绪（VM 关机）', tone: 'ok' },
      'not-configured': { label: '未配置', tone: 'warn' },
      unavailable: { label: '不可用', tone: 'error' },
      'vm-running-agent-unreachable': { label: '等待 guest 就绪', tone: 'warn' },
      unknown: { label: '未知状态', tone: 'neutral' },
    }

    function cuaInstalledText(data) {
      if (data.cua.installed) return '已挂载（cua / cua_run_code）'
      if (!data.cua.enabled) return '未挂载（自动电脑操作开关关闭）'
      return '未挂载 — ' + (data.cua.lastError || '执行条件尚未满足，保持静默')
    }

    function makeError(error) {
      return error instanceof Error ? error.message : String(error)
    }

    function CuaVmSection(props) {
      const [state, setState] = useState({ loading: true, data: null, error: null })
      const [busy, setBusy] = useState('')
      const [feedback, setFeedback] = useState(null)
      const [showDetails, setShowDetails] = useState(false)

      const load = useCallback(async () => {
        try {
          const response = await fetch('/api/cua-vm', { method: 'GET', cache: 'no-store', headers: { Accept: 'application/json' } })
          const payload = await response.json().catch(() => null)
          if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`)
          setState({ loading: false, data: payload, error: null })
        } catch (error) {
          setState((previous) => ({ loading: false, data: previous.data, error: makeError(error) }))
        }
      }, [])

      useEffect(() => {
        void load()
        const timer = setInterval(() => { void load() }, 15000)
        return () => clearInterval(timer)
      }, [load])

      const runAction = useCallback(async (action) => {
        setBusy(action)
        setFeedback(null)
        try {
          const response = await fetch('/api/cua-vm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ action }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`)
          if (action === 'start-setup') {
            if (!payload?.sessionId) throw new Error('宿主没有返回配置会话 id')
            setFeedback({ tone: 'ok', text: '配置会话已创建，正在打开…' })
            if (clientContext?.uiWorkspace?.openSession) {
              try { props?.close?.() } catch {}
              clientContext.uiWorkspace.openSession(payload.sessionId)
            } else {
              setFeedback({ tone: 'ok', text: '配置会话已创建：' + payload.sessionId + '（请从会话列表打开）' })
            }
          } else {
            setFeedback({ tone: 'ok', text: payload?.message || '已重新检测' })
            await load()
          }
        } catch (error) {
          setFeedback({ tone: 'error', text: '操作失败：' + makeError(error) })
        } finally {
          setBusy('')
        }
      }, [load])

      const data = state.data
      const status = STATUS[data?.status] || STATUS.unknown
      const badge = data ? status : { label: state.loading ? '正在检查…' : '检查失败', tone: 'neutral' }

      return h('section', { className: 'cvm-section', 'data-cua-vm-settings': true, 'aria-busy': state.loading || Boolean(busy) },
        h('h2', { className: 'cvm-heading' }, 'CUA 虚拟机'),
        h('p', { className: 'cvm-intro' },
          '把「自动电脑操作」限定在独立的 Windows 11 Hyper-V 虚拟机中：CUA 只能看到并操作 guest 的窗口、鼠标、键盘和剪贴板；宿主机的屏幕、前台窗口和剪贴板不受影响。'),
        state.error ? h('p', { className: 'cvm-notice', role: 'alert' }, '无法读取状态：' + state.error + '。请确认 DSH 的 Web 服务仍在运行。') : null,
        h('div', { className: 'cvm-card' },
          h('div', { className: 'cvm-status-line' },
            h('span', { className: 'cvm-badge', 'data-tone': badge.tone, 'data-cua-vm-status': data?.status || 'loading' }, badge.label),
            h('p', { className: 'cvm-message' }, data?.message || (state.loading ? '正在检查 VM、SSH 和 guest agent…' : '尚未收到状态')),
          ),
          data ? h('dl', { className: 'cvm-grid' },
            h('div', { className: 'cvm-pair' }, h('dt', null, '虚拟机'), h('dd', null, data.vm.name + ' · ' + data.vm.state)),
            h('div', { className: 'cvm-pair' }, h('dt', null, 'guest SSH'), h('dd', null, data.ssh.user + '@' + data.ssh.host + ':' + data.ssh.port)),
            h('div', { className: 'cvm-pair' }, h('dt', null, 'guest agent'), h('dd', null, data.agentReachable === true ? '可达' : data.agentReachable === false ? '尚未可达' : 'VM 未运行，未检测')),
            h('div', { className: 'cvm-pair' }, h('dt', null, 'CUA provider'), h('dd', null, cuaInstalledText(data))),
          ) : null,
          data && !data.cua.enabled
            ? h('p', { className: 'cvm-notice' }, '「自动电脑操作」开关当前未开启，因此 CUA 工具不会挂载。可在「插件 → 自动电脑操作」中开启；本页的一键配置入口仍然可用。')
            : null,
          h('div', { className: 'cvm-actions' },
            h(Button, { size: 'sm', variant: 'primary', disabled: Boolean(busy) || state.loading || !data, onClick: () => runAction('start-setup') },
              busy === 'start-setup' ? '正在创建配置会话…' : '一键配置 CUA 虚拟机'),
            h(Button, { size: 'sm', variant: 'outline', disabled: Boolean(busy), onClick: () => void load() }, '刷新状态'),
            h(Button, { size: 'sm', variant: 'outline', disabled: Boolean(busy), onClick: () => runAction('recheck') },
              busy === 'recheck' ? '正在重新检测…' : '重新检测'),
            data?.lastSetupSession?.sessionId
              ? h(Button, { size: 'sm', variant: 'ghost', disabled: Boolean(busy), onClick: () => { try { props?.close?.() } catch {}; clientContext?.uiWorkspace?.openSession?.(data.lastSetupSession.sessionId) } }, '打开最近配置会话')
              : null,
          ),
          feedback ? h('p', { className: 'cvm-feedback', 'data-tone': feedback.tone, role: 'status' }, feedback.text) : null,
          h('p', { className: 'cvm-hint' },
            '点击「一键配置」会新建一个独立的「配置 CUA 虚拟机」会话，由该会话运行体检并补齐配置。它不是全程无人值守：可能需要管理员权限、重启，以及自备或确认 Windows 11 ISO/授权。未点击时，插件不会自动改动 VM 或宿主。'),
          h('p', { className: 'cvm-hint' },
            '未就绪时插件保持静默：不挂载 CUA 工具、不弹窗、不回退到宿主机 CUA。配置完成后本页会自动复检；运行中 VM 掉线时，当前 CUA 调用会返回错误，但不会操作宿主机。'),
          h('details', { className: 'cvm-details', open: showDetails, onToggle: (event) => setShowDetails(event.currentTarget.open) },
            h('summary', null, '排查信息'),
            data ? h('div', { className: 'cvm-kv' },
              'stateDir: ' + data.stateDir + '\n' +
              'pluginDir: ' + data.pluginDir + '\n' +
              'SSH key: ' + (data.ssh.host ? data.ssh.user + '@' + data.ssh.host : '—') + '\n' +
              'cua.enabled: ' + data.cua.enabled + '\n' +
              'cua.installed: ' + data.cua.installed + '\n' +
              'cua.lastError: ' + (data.cua.lastError || '—') + '\n' +
              'checkedAt: ' + (data.cua.checkedAt ? new Date(data.cua.checkedAt).toLocaleString() : '—') + '\n' +
              'vm.error: ' + (data.vm.error || '—')
            ) : h('p', { className: 'cvm-hint' }, '尚未加载'),
          ),
        ),
      )
    }

    function apply(ctx) {
      clientContext = ctx
      if (typeof document !== 'undefined' && !document.getElementById('dsh-cua-vm-style')) {
        const style = document.createElement('style')
        style.id = 'dsh-cua-vm-style'
        style.textContent = CSS
        document.head.appendChild(style)
      }
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'cua-vm',
        order: 24,
        label: () => 'CUA 虚拟机',
      }, CuaVmSection))
    }

    exports.name = 'dsh-cua-vm'
    exports.inject = ['slots', 'uiWorkspace']
    exports.apply = apply
    return module.exports
  },
})
