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
.cvm-gate-alert { margin:0; border:.5px solid var(--dsw-alias-state-warn-label); border-radius:var(--dsw-radius-sm); padding:10px 12px; font-size:13px; line-height:20px; color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-2); }
.cvm-gate-alert strong { color:var(--dsw-alias-state-warn-label); }
.cvm-hint { margin:0; font-size:12px; line-height:19px; color:var(--dsw-alias-label-tertiary); }
.cvm-details summary { cursor:pointer; font-size:12px; color:var(--dsw-alias-label-tertiary); }
.cvm-details { margin-top:2px; }
.cvm-kv { margin:8px 0 0; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:11px; line-height:18px; white-space:pre-wrap; overflow-wrap:anywhere; color:var(--dsw-alias-label-tertiary); }
.cvm-display-card { border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md); padding:14px 16px; display:flex; flex-direction:column; gap:10px; background:var(--dsw-alias-bg-layer-1); }
.cvm-subheading { margin:0; font-size:14px; font-weight:600; }
.cvm-switch { display:flex; align-items:center; gap:8px; font-size:13px; line-height:20px; cursor:pointer; width:fit-content; }
.cvm-switch input { width:16px; height:16px; margin:0; accent-color:var(--dsw-alias-brand-primary); cursor:pointer; }
.cvm-options { display:flex; flex-direction:column; gap:8px; margin:0; padding:0 0 0 2px; border:0; }
.cvm-options legend { padding:0; margin-bottom:6px; font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary); }
.cvm-option { display:flex; align-items:flex-start; gap:8px; font-size:13px; line-height:20px; cursor:pointer; }
.cvm-option input { width:15px; height:15px; margin:3px 0 0; accent-color:var(--dsw-alias-brand-primary); cursor:pointer; }
.cvm-option[data-disabled="true"] { opacity:.5; cursor:not-allowed; }
.cvm-option-body { display:flex; flex-direction:column; gap:2px; min-width:0; }
.cvm-recommend { display:inline-block; margin-left:6px; padding:0 6px; border-radius:999px; border:1px solid currentColor; font-size:11px; line-height:17px; color:var(--dsw-alias-state-success-primary); vertical-align:1px; }
.cvm-field { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin:0 0 0 23px; font-size:12px; line-height:20px; color:var(--dsw-alias-label-secondary); }
.cvm-select { border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-sm); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font-size:12px; line-height:18px; padding:3px 6px; min-width:160px; }
.cvm-display-hint { margin:0; font-size:12px; line-height:19px; color:var(--dsw-alias-label-tertiary); }
`

    const STATUS = {
      ready: { label: '已就绪', tone: 'ok' },
      'ready-off': { label: '已就绪（VM 关机）', tone: 'ok' },
      'not-configured': { label: '未配置', tone: 'warn' },
      unavailable: { label: '不可用', tone: 'error' },
      'vm-running-agent-unreachable': { label: '等待 guest 就绪', tone: 'warn' },
      'cua-disabled': { label: '未启用（需开启「自动电脑操作」）', tone: 'warn' },
      unknown: { label: '未知状态', tone: 'neutral' },
    }

    function cuaInstalledText(data) {
      if (data.cua.installed) return '已挂载（cua / cua_run_code）'
      if (!data.cua.enabled) return '未挂载（需先开启「自动电脑操作」）'
      return '未挂载 — ' + (data.cua.lastError || '执行条件尚未满足，保持静默')
    }

    function makeError(error) {
      return error instanceof Error ? error.message : String(error)
    }

    const DISPLAY_MODE_LABELS = {
      'bottom-right': '固定在右下角',
      'bottom-left': '固定在左下角',
      secondary: '适配副屏',
    }
    const FALLBACK_SIZES = {
      small: { label: '小（480×270）', width: 480, height: 270 },
      medium: { label: '中（640×360）', width: 640, height: 360 },
      large: { label: '大（800×450）', width: 800, height: 450 },
    }

    function secondariesOf(display) {
      return (display?.monitors || []).filter((monitor) => !monitor.primary)
    }

    function monitorText(monitor) {
      const bounds = monitor?.bounds || {}
      return (monitor?.id || '?') + '（' + (bounds.width ?? '?') + '×' + (bounds.height ?? '?') + '）'
    }

    function CuaVmSection(props) {
      const [state, setState] = useState({ loading: true, data: null, error: null })
      const [busy, setBusy] = useState('')
      const [feedback, setFeedback] = useState(null)
      const [showDetails, setShowDetails] = useState(false)
      const [displayBusy, setDisplayBusy] = useState(false)
      const [displayFeedback, setDisplayFeedback] = useState(null)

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
            setFeedback({ tone: 'ok', text: '状态已刷新。' })
            if (payload?.status) setState({ loading: false, data: payload, error: null })
            else await load()
          }
        } catch (error) {
          setFeedback({ tone: 'error', text: '操作失败：' + makeError(error) })
        } finally {
          setBusy('')
        }
      }, [load])

      const applyDisplay = useCallback(async (patch) => {
        const display = state.data?.display
        if (!display) return
        const secondaries = secondariesOf(display)
        const next = {
          visible: patch.visible !== undefined ? patch.visible : display.visible,
          mode: patch.mode !== undefined ? patch.mode : display.mode,
          size: patch.size !== undefined ? patch.size : display.size,
          secondaryScreen: patch.secondaryScreen !== undefined ? patch.secondaryScreen : display.secondaryScreen,
        }
        if (next.mode === 'secondary' && !next.secondaryScreen && secondaries.length > 0) next.secondaryScreen = secondaries[0].id
        setDisplayBusy(true)
        setDisplayFeedback(null)
        try {
          const response = await fetch('/api/cua-vm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ action: 'set-display', display: next }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`)
          if (payload?.display) setState({ loading: false, data: payload, error: null })
          else await load()
          setDisplayFeedback({ tone: 'ok', text: next.visible ? 'VM 可视化设置已应用。' : '已关闭 VM 窗口。' })
        } catch (error) {
          setDisplayFeedback({ tone: 'error', text: '应用显示设置失败：' + makeError(error) })
          await load()
        } finally {
          setDisplayBusy(false)
        }
      }, [state.data, load])

      const data = state.data
      const cuaOff = data?.cua?.enabled === false
      const statusKey = cuaOff ? 'cua-disabled' : data?.status
      const status = STATUS[statusKey] || STATUS.unknown
      const vmReady = data?.status === 'ready' || data?.status === 'ready-off'
      const setupReady = vmReady
      const badge = data ? status : { label: state.loading ? '正在检查…' : '检查失败', tone: 'neutral' }
      const setupLabel = setupReady
        ? (cuaOff ? 'VM 已就绪（待开启自动电脑操作）' : 'VM 环境已就绪')
        : busy === 'start-setup' ? '正在创建配置会话…' : '一键配置 CUA 虚拟机'
      const setupTitle = setupReady
        ? (cuaOff
            ? 'VM 已完成配置，但内置「自动电脑操作」开关未开启；请先在插件页开启，开启后会自动挂载 CUA 工具'
            : 'VM 已完成配置并通过体检，无需再次运行一键配置')
        : undefined
      const display = data?.display
      const secondaries = secondariesOf(display)
      const sizes = display?.sizes || FALLBACK_SIZES
      const displayOn = display?.visible === true
      const modeOrder = secondaries.length > 0
        ? ['secondary', 'bottom-right', 'bottom-left']
        : ['bottom-right', 'bottom-left', 'secondary']

      return h('section', { className: 'cvm-section', 'data-cua-vm-settings': true, 'aria-busy': state.loading || Boolean(busy) },
        h('h2', { className: 'cvm-heading' }, 'CUA 虚拟机'),
        h('p', { className: 'cvm-intro' },
          '把「自动电脑操作」限定在独立的 Windows 10/11 Hyper-V 虚拟机中：CUA 只能看到并操作 guest 的窗口、鼠标、键盘和剪贴板；宿主机的屏幕、前台窗口和剪贴板不受影响。'),
        state.error ? h('p', { className: 'cvm-notice', role: 'alert' }, '无法读取状态：' + state.error + '。请确认 DSH 的 Web 服务仍在运行。') : null,
        cuaOff
          ? h('div', { className: 'cvm-gate-alert', role: 'alert', 'data-cua-vm-gate': 'cua-disabled' },
              h('strong', null, 'CUA 工具未挂载：'), '请先在「插件 → 内置插件配置」开启「自动电脑操作」。VM 就绪不等于 CUA 可用。')
          : null,
        h('div', { className: 'cvm-card' },
          h('div', { className: 'cvm-status-line' },
            h('span', { className: 'cvm-badge', 'data-tone': badge.tone, 'data-cua-vm-status': statusKey || 'loading' }, badge.label),
            h('p', { className: 'cvm-message' }, data?.message || (state.loading ? '正在检查 VM、SSH 和 guest agent…' : '尚未收到状态')),
          ),
          data ? h('dl', { className: 'cvm-grid' },
            h('div', { className: 'cvm-pair' }, h('dt', null, '虚拟机'), h('dd', null, data.vm.name + ' · ' + data.vm.state)),
            h('div', { className: 'cvm-pair' }, h('dt', null, 'guest SSH'), h('dd', null, data.ssh.user + '@' + data.ssh.host + ':' + data.ssh.port)),
            h('div', { className: 'cvm-pair' }, h('dt', null, 'guest agent'), h('dd', null, data.agentReachable === true ? '可达' : data.agentReachable === false ? '尚未可达' : 'VM 未运行，未检测')),
            h('div', { className: 'cvm-pair' }, h('dt', null, 'CUA provider'), h('dd', null, cuaInstalledText(data))),
          ) : null,
          h('div', { className: 'cvm-actions' },
            h(Button, {
              size: 'sm',
              variant: 'primary',
              disabled: Boolean(busy) || state.loading || !data || setupReady,
              title: setupTitle,
              onClick: () => runAction('start-setup'),
            }, setupLabel),
            h(Button, { size: 'sm', variant: 'outline', disabled: Boolean(busy) || state.loading || !data, onClick: () => runAction('recheck') },
              busy === 'recheck' ? '正在刷新状态…' : '刷新状态'),
            data?.lastSetupSession?.sessionId
              ? h(Button, { size: 'sm', variant: 'ghost', disabled: Boolean(busy), onClick: () => { try { props?.close?.() } catch {}; clientContext?.uiWorkspace?.openSession?.(data.lastSetupSession.sessionId) } }, '打开最近配置会话')
              : null,
          ),
          feedback ? h('p', { className: 'cvm-feedback', 'data-tone': feedback.tone, role: 'status' }, feedback.text) : null,
          h('p', { className: 'cvm-hint' },
            cuaOff
              ? setupReady
                ? 'VM 已完成配置，无需重复执行「一键配置」；请先开启「自动电脑操作」，开启后本页会自动复检并挂载 CUA 工具。'
                : '点击「一键配置」可补齐 VM 配置；但即使 VM 就绪，仍需在插件页开启「自动电脑操作」才会挂载 CUA 工具。'
              : setupReady
                ? 'VM 已完成配置并通过体检，无需重复执行「一键配置」。若环境发生变化，可点「刷新状态」重新执行完整检测；本页也会每 15 秒自动复检。'
                : '点击「一键配置」会新建一个独立的「配置 CUA 虚拟机」会话，由该会话运行体检并补齐配置。它不是全程无人值守：可能需要管理员权限、重启，以及自备或确认 Windows 10/11 ISO/授权。未点击时，插件不会自动改动 VM 或宿主。'),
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
        h('div', { className: 'cvm-display-card', 'data-cua-vm-display': true },
          h('h3', { className: 'cvm-subheading' }, 'VM 可视化（宿主桌面窗口）'),
          h('p', { className: 'cvm-display-hint' },
            '默认关闭，CUA 完全在 guest 内运行。开启后会在宿主桌面显示一个 VMConnect 基本会话窗口；该窗口可交互，会短暂抢占一次焦点，且你在窗口内的点击/输入会影响 guest。'),
          !display
            ? h('p', { className: 'cvm-hint' }, state.loading ? '正在读取显示器信息…' : '显示设置需要插件 API 可用。')
            : h(React.Fragment, null,
              display.monitorsError ? h('p', { className: 'cvm-notice', role: 'alert' }, '显示器检测失败：' + display.monitorsError + '。当前只能使用固定角落模式。') : null,
              h('label', { className: 'cvm-switch' },
                h('input', {
                  type: 'checkbox',
                  checked: displayOn,
                  disabled: displayBusy,
                  'data-cua-vm-visible-toggle': true,
                  onChange: (event) => void applyDisplay({ visible: event.target.checked }),
                }),
                h('span', null, '在宿主桌面显示 VM 窗口'),
              ),
              displayOn
                ? h(React.Fragment, null,
                  h('fieldset', { className: 'cvm-options' },
                    h('legend', null, '窗口模式'),
                    modeOrder.map((mode) => {
                      const unavailable = mode === 'secondary' && secondaries.length === 0
                      const secondary = mode === 'secondary'
                      const description = secondary
                        ? (unavailable ? '未检测到副屏；接入第二块显示器后可选用。' : secondaries.length > 1 ? '铺满所选的副屏。' : '铺满副屏 ' + monitorText(secondaries[0]) + '。')
                        : mode === 'bottom-right' ? '主屏工作区右下角，可调窗口规格。' : '主屏工作区左下角，可调窗口规格。'
                      return h('label', { key: mode, className: 'cvm-option', 'data-disabled': unavailable ? 'true' : 'false', 'data-cua-vm-mode': mode },
                        h('input', {
                          type: 'radio',
                          name: 'cvm-display-mode',
                          value: mode,
                          checked: display.mode === mode,
                          disabled: displayBusy || unavailable,
                          onChange: () => void applyDisplay({
                            mode,
                            secondaryScreen: secondary ? (display.secondaryScreen || secondaries[0]?.id || null) : display.secondaryScreen,
                          }),
                        }),
                        h('span', { className: 'cvm-option-body' },
                          h('span', null, DISPLAY_MODE_LABELS[mode], secondary && secondaries.length > 0 ? h('span', { className: 'cvm-recommend' }, '推荐') : null),
                          h('span', { className: 'cvm-hint' }, description),
                        ),
                      )
                    }),
                  ),
                  display.mode === 'secondary'
                    ? (secondaries.length > 1
                      ? h('div', { className: 'cvm-field' },
                        h('span', null, '默认适配副屏'),
                        h('select', {
                          className: 'cvm-select',
                          value: display.secondaryScreen || secondaries[0]?.id || '',
                          disabled: displayBusy,
                          'data-cua-vm-secondary-select': true,
                          onChange: (event) => void applyDisplay({ secondaryScreen: event.target.value }),
                        }, secondaries.map((monitor, index) => h('option', { key: monitor.id, value: monitor.id }, '副屏 ' + (index + 1) + ' · ' + monitorText(monitor)))),
                      )
                      : null)
                    : h('div', { className: 'cvm-field' },
                      h('span', null, '窗口规格'),
                      h('select', {
                        className: 'cvm-select',
                        value: display.size,
                        disabled: displayBusy,
                        'data-cua-vm-size': true,
                        onChange: (event) => void applyDisplay({ size: event.target.value }),
                      }, Object.entries(sizes).map(([key, info]) => h('option', { key, value: key }, info?.label || key))),
                    ),
                  h('p', { className: 'cvm-display-hint' },
                    '固定角落模式按主屏工作区（扣除任务栏）定位，默认置顶；窗口可被拖动。检测到 ' + ((display.monitors || []).length) + ' 块显示器' +
                    (secondaries.length > 0 ? '（含 ' + secondaries.length + ' 块副屏，已优先推荐「适配副屏」）' : '（未检测到副屏，可选择固定角落模式）') + '。'),
                  display.window?.ok === false && display.window?.error
                    ? h('p', { className: 'cvm-notice', role: 'status' }, '上次窗口操作未成功：' + display.window.error)
                    : null,
                )
                : h('p', { className: 'cvm-display-hint' }, '开启后可选择：固定在右下角 / 左下角（各 3 种窗口规格），或适配副屏（检测到 2 块及以上显示器时优先推荐）。'),
              displayFeedback ? h('p', { className: 'cvm-feedback', 'data-tone': displayFeedback.tone, role: 'status' }, displayFeedback.text) : null,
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
