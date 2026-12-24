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
.cvm-input { border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-sm); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font-size:12px; line-height:18px; padding:3px 6px; min-width:200px; box-sizing:border-box; }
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
    const CUA_MODE_OPTIONS = [
      {
        value: 'auto',
        title: '优先 VM CUA，按会话需要自动切换',
        description: '默认。绝大多数任务都在隔离 VM 中完成：网页浏览/下载（开启 VM 联网后）、文档与文件处理（guest 内应用，或通过共享文件夹同步 host↔guest 指定目录）、guest 内应用操作等。仅当任务明确需要宿主独有能力时，agent 才会通过 cua_target 申请临时切到宿主 CUA（需你的确认）：例如操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置（Hyper-V、宿主系统/代理设置等），或必须直接操作仅存在于宿主桌面的窗口/未共享到 guest 的宿主路径。宿主工作完成后或本轮结束自动切回 VM。',
      },
      {
        value: 'vm',
        title: '仅使用 VM CUA',
        description: '任何 CUA 操作都只在隔离 VM 中进行，不会切换到宿主。开启 VM 联网（NAT/代理）后，网页浏览、下载等仍可完成；通过共享文件夹同步 host↔guest 指定目录后，文件也可以读写；guest 内应用/文档处理照常。但仍无法完成需要宿主独有能力的任务，例如：操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置（Hyper-V、宿主系统/代理设置等），或直接操作仅存在于宿主桌面的窗口/未共享到 guest 的宿主路径。',
      },
      {
        value: 'manual',
        title: '手动切换',
        description: 'CUA 指向的环境只由你在下方按钮手动切换；插件不会根据任务、轮末或超时自动切换。默认指向 VM：多数任务（网页、文档/文件处理等，配合 VM 联网/共享文件夹）可在 VM 完成；只有确实需要宿主独有能力时才在下方手动切到宿主，完成后切回 VM。适合需要明确控制每次 CUA 在宿主还是 VM 中执行的场景。',
      },
    ]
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
      const [networkBusy, setNetworkBusy] = useState(false)
      const [networkFeedback, setNetworkFeedback] = useState(null)
      const [guestBusy, setGuestBusy] = useState('')
      const [guestFeedback, setGuestFeedback] = useState(null)
      const [lifecycleBusy, setLifecycleBusy] = useState(false)
      const [lifecycleFeedback, setLifecycleFeedback] = useState(null)
      const [sharedBusy, setSharedBusy] = useState('')
      const [sharedFeedback, setSharedFeedback] = useState(null)
      const [cuaModeBusy, setCuaModeBusy] = useState('')
      const [cuaModeFeedback, setCuaModeFeedback] = useState(null)
      const [proxyDraft, setProxyDraft] = useState({ mode: 'direct', host: '', port: '' })
      const [tzDraft, setTzDraft] = useState({ mode: 'follow', id: '' })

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

      useEffect(() => {
        const proxy = state.data?.network?.proxy
        if (proxy) setProxyDraft({ mode: proxy.mode || 'direct', host: proxy.host || '', port: proxy.port ? String(proxy.port) : '' })
      }, [state.data?.network?.proxy?.mode, state.data?.network?.proxy?.host, state.data?.network?.proxy?.port])

      useEffect(() => {
        const timezone = state.data?.guestSettings?.timezone
        if (timezone) setTzDraft({ mode: timezone.mode || 'follow', id: timezone.id || '' })
      }, [state.data?.guestSettings?.timezone?.mode, state.data?.guestSettings?.timezone?.id])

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
          guestResolution: patch.guestResolution !== undefined ? patch.guestResolution : display.guestResolution,
        }
        if (next.mode === 'secondary' && !next.secondaryScreen && secondaries.length > 0) next.secondaryScreen = secondaries[0].id
        setDisplayBusy(true)
        setDisplayFeedback(null)
        if (next.visible) {
          setDisplayFeedback({ tone: 'ok', text: '正在应用 VM 可视化设置；如 guest 基本会话尚未生效，会自动重启 guest 并等待就绪（约 20–40 秒）…' })
        }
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
          const windowFailed = next.visible && payload?.display?.window?.ok === false
          const guestFailed = patch.guestResolution !== undefined && payload?.display?.guestDisplay?.ok === false
          if (windowFailed) {
            setDisplayFeedback({ tone: 'error', text: '设置已保存，但 VM 窗口未打开：' + (payload.display.window.error || '未知错误') })
          } else if (guestFailed) {
            setDisplayFeedback({ tone: 'error', text: '设置已保存，但 guest 分辨率应用失败：' + (payload.display.guestDisplay.error || '未知错误') })
          } else {
            setDisplayFeedback({ tone: 'ok', text: patch.guestResolution !== undefined ? 'guest 分辨率设置已应用。' : next.visible ? 'VM 可视化设置已应用。' : '已关闭 VM 窗口。' })
          }
        } catch (error) {
          setDisplayFeedback({ tone: 'error', text: '应用显示设置失败：' + makeError(error) })
          await load()
        } finally {
          setDisplayBusy(false)
        }
      }, [state.data, load])

      const applyCuaMode = useCallback(async (mode) => {
        setCuaModeBusy('mode')
        setCuaModeFeedback({ tone: 'ok', text: '正在切换 CUA 模式…' })
        try {
          const response = await fetch('/api/cua-vm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ action: 'set-cua-mode', mode }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`)
          if (payload?.display) setState({ loading: false, data: payload, error: null })
          else await load()
          const option = CUA_MODE_OPTIONS.find((item) => item.value === mode)
          const suffix = mode === 'manual'
            ? ' 请在下方按钮手动选择 CUA 指向环境。'
            : mode === 'vm'
              ? ' 所有 CUA 操作将只在隔离 VM 中执行。'
              : ' 普通任务使用 VM；任务需要时会通过 cua_target 请求确认并临时切换。'
          setCuaModeFeedback({ tone: 'ok', text: '已切换为 CUA 模式：' + (option?.title || mode) + '。' + suffix })
        } catch (error) {
          setCuaModeFeedback({ tone: 'error', text: '切换 CUA 模式失败：' + makeError(error) })
          await load()
        } finally {
          setCuaModeBusy('')
        }
      }, [load])

      const switchManualTarget = useCallback(async (target) => {
        setCuaModeBusy('target:' + target)
        setCuaModeFeedback({ tone: 'ok', text: target === 'host' ? '正在手动切换到宿主 CUA…' : '正在手动切回 VM CUA…' })
        const startedAt = Date.now()
        try {
          const response = await fetch('/api/cua-vm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ action: 'manual-cua-target', target }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`)
          if (payload?.display) setState({ loading: false, data: payload, error: null })
          else await load()
          setCuaModeFeedback({
            tone: 'ok',
            text: (target === 'host' ? '已手动切到宿主 CUA' : '已手动切回 VM CUA') + '（耗时 ' + ((Date.now() - startedAt) / 1000).toFixed(1) + ' 秒）。' +
              (target === 'host' ? ' 现在 cua / cua_run_code 会操作宿主桌面；完成后请点「切回 VM CUA」。' : ' 后续 CUA 将操作隔离 VM（VM 若已关机，首次调用会按需启动）。'),
          })
        } catch (error) {
          setCuaModeFeedback({ tone: 'error', text: '手动切换 CUA 目标失败：' + makeError(error) })
          await load()
        } finally {
          setCuaModeBusy('')
        }
      }, [load])

      const applyNetwork = useCallback(async (input, successText) => {
        const request = typeof input === 'boolean' ? { enabled: input } : input
        setNetworkBusy(true)
        setNetworkFeedback(null)
        try {
          const response = await fetch('/api/cua-vm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ action: 'set-network', ...request }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`)
          if (payload?.status) setState({ loading: false, data: payload, error: null })
          else await load()
          setNetworkFeedback({
            tone: 'ok',
            text: successText ?? (request.enabled
              ? 'VM 联网已开启：NAT、guest 网关与 DNS 已配置，并已通过 HTTPS 验证。'
              : 'VM 联网已关闭：已移除 NAT 并恢复 host-only。'),
          })
        } catch (error) {
          setNetworkFeedback({ tone: 'error', text: (request.enabled ? '启用' : '更新') + ' VM 联网失败：' + makeError(error) })
          await load()
        } finally {
          setNetworkBusy(false)
        }
      }, [load])

      const postGuestSettings = useCallback(async (patch) => {
        const response = await fetch('/api/cua-vm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ action: 'set-guest-settings', settings: patch }),
        })
        const payload = await response.json().catch(() => null)
        if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`)
        if (payload?.status) setState({ loading: false, data: payload, error: null })
        else await load()
        return payload
      }, [load])

      const applyGuest = useCallback(async (patch, successText, feedbackTarget = 'guest') => {
        const setTargetFeedback = feedbackTarget === 'shared' ? setSharedFeedback : setGuestFeedback
        setGuestBusy('guest')
        setTargetFeedback(null)
        try {
          const payload = await postGuestSettings(patch)
          setTargetFeedback({ tone: 'ok', text: successText + (payload?.guestResult?.needsReboot ? ' 需要重启 guest 后生效。' : '') })
        } catch (error) {
          setTargetFeedback({ tone: 'error', text: (feedbackTarget === 'shared' ? '应用共享文件夹设置失败：' : '应用 guest 设置失败：') + makeError(error) })
          await load()
        } finally {
          setGuestBusy('')
        }
      }, [postGuestSettings, load])

      const applyLifecycle = useCallback(async (patch) => {
        setLifecycleBusy(true)
        setLifecycleFeedback(null)
        try {
          await postGuestSettings({ lifecycle: patch })
          setLifecycleFeedback({ tone: 'ok', text: '生命周期设置已保存并生效。' })
        } catch (error) {
          setLifecycleFeedback({ tone: 'error', text: '保存生命周期设置失败：' + makeError(error) })
          await load()
        } finally {
          setLifecycleBusy(false)
        }
      }, [postGuestSettings, load])

      const syncShared = useCallback(async (direction) => {
        setSharedBusy(direction)
        setSharedFeedback(null)
        try {
          const response = await fetch('/api/cua-vm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ action: 'shared-folder', direction }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`)
          if (payload?.status) setState({ loading: false, data: payload, error: null })
          else await load()
          const count = payload?.sharedResult?.copiedFiles
          setSharedFeedback({
            tone: 'ok',
            text: direction === 'in'
              ? '共享文件夹已同步到 guest（' + (count ?? 0) + ' 个文件）。'
              : '共享文件夹已从 guest 取回（' + (count ?? 0) + ' 个文件）。',
          })
        } catch (error) {
          setSharedFeedback({ tone: 'error', text: '同步共享文件夹失败：' + makeError(error) })
          await load()
        } finally {
          setSharedBusy('')
        }
      }, [load])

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
      const network = data?.network
      const networkOn = network?.internet === true
      const guestSettings = data?.guestSettings
      const timezone = guestSettings?.timezone
      const sharedFolder = guestSettings?.sharedFolder
      const lifecycle = guestSettings?.lifecycle
      const guestDisplay = display?.guestDisplay
      const secondaries = secondariesOf(display)
      const sizes = display?.sizes || FALLBACK_SIZES
      const displayOn = display?.visible === true
      const modeOrder = secondaries.length > 0
        ? ['secondary', 'bottom-right', 'bottom-left']
        : ['bottom-right', 'bottom-left', 'secondary']

      return h('section', { className: 'cvm-section', 'data-cua-vm-settings': true, 'aria-busy': state.loading || Boolean(busy) },
        h('h2', { className: 'cvm-heading' }, 'CUA 虚拟机'),
        h('p', { className: 'cvm-intro' },
          '默认把「自动电脑操作」放在独立的 Windows 10/11 Hyper-V 虚拟机中：CUA 在 VM 内独立操作、不打扰宿主；可在下方「CUA 模式」选择「优先 VM CUA」（仅宿主独有能力经你确认后临时切到宿主）、「仅使用 VM CUA」或「手动切换」。切到宿主 CUA 时，CUA 会操作宿主桌面。'),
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
        h('div', { className: 'cvm-display-card', 'data-cua-vm-cua-mode': true },
          h('h3', { className: 'cvm-subheading' }, 'CUA 模式'),
          h('p', { className: 'cvm-display-hint' },
            '选择 CUA 的运行环境与切换方式。默认「优先 VM CUA」：普通任务全部在隔离 VM 中运行，只有会话任务明确需要宿主时才申请临时切换（需你确认）。'),
          !data
            ? h('p', { className: 'cvm-hint' }, state.loading ? '正在读取 CUA 模式…' : 'CUA 模式设置需要插件 API 可用。')
            : h(React.Fragment, null,
              h('fieldset', { className: 'cvm-options' },
                h('legend', null, 'CUA 模式'),
                CUA_MODE_OPTIONS.map((option) => h('label', { key: option.value, className: 'cvm-option', 'data-disabled': cuaModeBusy ? 'true' : 'false', 'data-cua-vm-cua-mode': option.value },
                  h('input', {
                    type: 'radio',
                    name: 'cvm-cua-mode',
                    value: option.value,
                    checked: (data.cuaMode || 'auto') === option.value,
                    disabled: Boolean(cuaModeBusy) || state.loading,
                    onChange: () => void applyCuaMode(option.value),
                  }),
                  h('span', { className: 'cvm-option-body' },
                    h('span', null, option.title, option.value === 'auto' ? h('span', { className: 'cvm-recommend' }, '默认') : null),
                    h('span', { className: 'cvm-hint' }, option.description),
                  ),
                )),
              ),
              h('p', { className: 'cvm-hint', 'data-cua-vm-target-status': true },
                '当前 CUA 指向：' + (data.proto?.mode === 'host' ? '宿主 cua-windows' : 'VM cua-vm') +
                '（VM provider：' + (data.proto?.vm ? '已安装' : '未安装') + '；宿主 provider：' + (data.proto?.host ? '已安装' : '未安装') +
                '；宿主 cua-windows：' + (data.proto?.hostAvailable === false ? '不可用' : '可用') + '）。'),
              (data.cuaMode || 'auto') === 'manual'
                ? h(React.Fragment, null,
                  h('div', { className: 'cvm-actions' },
                    h(Button, {
                      size: 'sm',
                      variant: 'primary',
                      disabled: Boolean(cuaModeBusy) || state.loading || data.proto?.hostAvailable === false || data.proto?.mode === 'host',
                      'data-cua-vm-manual-host': true,
                      onClick: () => void switchManualTarget('host'),
                    }, cuaModeBusy === 'target:host' ? '正在切到宿主 CUA…' : '切到宿主 CUA'),
                    h(Button, {
                      size: 'sm',
                      variant: 'outline',
                      disabled: Boolean(cuaModeBusy) || state.loading || data.proto?.mode === 'vm',
                      'data-cua-vm-manual-vm': true,
                      onClick: () => void switchManualTarget('vm'),
                    }, cuaModeBusy === 'target:vm' ? '正在切回 VM CUA…' : '切回 VM CUA'),
                  ),
                  h('p', { className: 'cvm-hint' },
                    '手动模式下插件不会自动切换，也不会在轮末或超时自动回切；只有点击上方按钮才会改变 CUA 指向。切到宿主后 cua_run_code 会操作宿主桌面；切换会释放并重装 VM provider，可能关闭 VM 窗口并按生命周期设置关闭 VM。'),
                )
                : null,
              cuaModeFeedback ? h('p', { className: 'cvm-feedback', 'data-tone': cuaModeFeedback.tone, role: 'status' }, cuaModeFeedback.text) : null,
            ),
        ),
        h('div', { className: 'cvm-display-card', 'data-cua-vm-display': true },
          h('h3', { className: 'cvm-subheading' }, 'VM 可视化（宿主桌面窗口）'),
          h('p', { className: 'cvm-display-hint' },
            '默认关闭，CUA 完全在 guest 内运行。开启后会在宿主桌面显示一个 VMConnect 基本会话窗口；该窗口可交互，会短暂抢占一次焦点，且你在窗口内的点击/输入会影响 guest。首次开启或 VM 冷启动后，如 guest 基本会话设置尚未生效，插件会自动重启 guest 一次并等待就绪（约 20–40 秒，期间 CUA 会中断），随后自动打开窗口。'),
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
              h('div', { className: 'cvm-field' },
                h('span', null, 'guest 分辨率'),
                h('select', {
                  className: 'cvm-select',
                  value: display.guestResolution || 'auto',
                  disabled: displayBusy,
                  'data-cua-vm-guest-resolution': true,
                  onChange: (event) => void applyDisplay({ guestResolution: event.target.value }),
                }, Object.entries(display.guestResolutionOptions || { auto: '自动（跟随窗口模式）' }).map(([key, label]) => h('option', { key, value: key }, label))),
              ),
              h('p', { className: 'cvm-hint', 'data-cua-vm-effective-resolution': true },
                'CUA 实际工作区：' + (display.effectiveGuestResolution?.width ?? '?') + '×' + (display.effectiveGuestResolution?.height ?? '?') +
                '（' + ({ manual: '手动选择', 'auto-secondary': '跟随副屏逻辑像素', 'auto-default': '自动默认 16:9' }[display.effectiveGuestResolution?.source] || '自动') + '）。' +
                (guestDisplay?.ok === false
                  ? ' 上次应用失败：' + (guestDisplay.error || '未知错误') + (display.visible === false && data?.vm?.state !== 'Running' ? '（VM 未运行，将在就绪时重试）' : '')
                  : guestDisplay?.ok === true ? ' 最近应用成功（' + new Date(guestDisplay.at).toLocaleTimeString() + '）。' : '')),
              displayFeedback ? h('p', { className: 'cvm-feedback', 'data-tone': displayFeedback.tone, role: 'status' }, displayFeedback.text) : null,
            ),
        ),
        h('div', { className: 'cvm-display-card', 'data-cua-vm-network': true },
          h('h3', { className: 'cvm-subheading' }, 'VM 联网（NAT 外网）'),
          h('p', { className: 'cvm-display-hint' },
            '默认关闭（host-only 内网，guest 无法访问公网）。打开开关会立即在宿主创建 WinNAT DSH-CUA-NAT，并给 guest 配置默认网关 192.168.250.1 与 DNS 223.5.5.5 / 1.1.1.1；关闭会立即撤销并恢复 host-only。开启联网会削弱网络隔离，请只在需要网页操作时开启。'),
          !data
            ? h('p', { className: 'cvm-hint' }, state.loading ? '正在读取网络状态…' : '网络设置需要插件 API 可用。')
            : h(React.Fragment, null,
              h('label', { className: 'cvm-switch' },
                h('input', {
                  type: 'checkbox',
                  checked: networkOn,
                  disabled: networkBusy || state.loading,
                  'data-cua-vm-network-toggle': true,
                  onChange: (event) => void applyNetwork(event.target.checked),
                }),
                h('span', null, '允许 VM 访问互联网（NAT）'),
              ),
              h('p', { className: 'cvm-hint' },
                networkOn
                  ? (network?.last?.ok === true
                    ? '已开启；最近应用成功（' + new Date(network.last.at).toLocaleTimeString() + '）。'
                    : network?.last?.ok === false
                      ? '上次应用失败：' + (network.last.error || '未知错误')
                      : '已开启。若网络异常，可关闭后重新打开，或运行一键配置校验/修复。')
                  : '当前 host-only：guest 没有默认网关与 DNS，无法访问公网网页。'),
              h('div', { className: 'cvm-field' },
                h('span', null, '联网方式'),
                h('select', {
                  className: 'cvm-select',
                  value: proxyDraft.mode,
                  disabled: networkBusy || state.loading,
                  'data-cua-vm-proxy-mode': true,
                  onChange: (event) => setProxyDraft((previous) => ({ ...previous, mode: event.target.value })),
                },
                  h('option', { value: 'direct' }, '直连 NAT（默认）'),
                  h('option', { value: 'host' }, '跟随 host 系统代理'),
                  h('option', { value: 'custom' }, '自定义代理'),
                ),
              ),
              proxyDraft.mode === 'custom'
                ? h('div', { className: 'cvm-field' },
                  h('span', null, '代理地址'),
                  h('input', { className: 'cvm-input', value: proxyDraft.host, placeholder: 'host 或 IP', 'data-cua-vm-proxy-host': true, onChange: (event) => setProxyDraft((previous) => ({ ...previous, host: event.target.value })) }),
                  h('span', null, '端口'),
                  h('input', { className: 'cvm-input', style: { minWidth: '80px', width: '80px' }, value: proxyDraft.port, placeholder: '8080', inputMode: 'numeric', 'data-cua-vm-proxy-port': true, onChange: (event) => setProxyDraft((previous) => ({ ...previous, port: event.target.value })) }),
                )
                : null,
              h('div', { className: 'cvm-actions' },
                h(Button, {
                  size: 'sm',
                  variant: 'outline',
                  disabled: networkBusy || state.loading,
                  'data-cua-vm-proxy-apply': true,
                  onClick: () => void applyNetwork({ enabled: networkOn, proxy: { mode: proxyDraft.mode, host: proxyDraft.host, port: Number(proxyDraft.port) || 0 } }, '联网方式已应用。'),
                }, '应用联网方式'),
              ),
              h('p', { className: 'cvm-hint' },
                proxyDraft.mode === 'host'
                  ? '读取 host 系统代理；若为 127.0.0.1 等回环地址，宿主会创建仅 guest 可访问的转发（192.168.250.1:47800）。仅在联网总开关打开后生效，关闭总开关会撤销转发与 guest 代理。'
                  : proxyDraft.mode === 'custom'
                    ? 'guest 将使用所填写的代理（host:port）；请确保该代理对 guest 可达。'
                    : 'guest 直连 NAT，不设置系统代理。'),
              networkFeedback ? h('p', { className: 'cvm-feedback', 'data-tone': networkFeedback.tone, role: 'status' }, networkFeedback.text) : null,
            ),
        ),
        h('div', { className: 'cvm-display-card', 'data-cua-vm-guest-env': true },
          h('h3', { className: 'cvm-subheading' }, 'guest 环境（UAC / 时区）'),
          !data
            ? h('p', { className: 'cvm-hint' }, state.loading ? '正在读取 guest 设置…' : 'guest 设置需要插件 API 可用。')
            : h(React.Fragment, null,
              h('label', { className: 'cvm-switch' },
                h('input', {
                  type: 'checkbox',
                  checked: guestSettings?.disableUac === true,
                  disabled: Boolean(guestBusy) || state.loading,
                  'data-cua-vm-uac-toggle': true,
                  onChange: (event) => void applyGuest({ disableUac: event.target.checked }, event.target.checked ? '已关闭 guest UAC。' : '已恢复 guest UAC 开启。'),
                }),
                h('span', null, '关闭 guest UAC（允许管理员进程静默提权）'),
              ),
              h('p', { className: 'cvm-hint' },
                guestSettings?.disableUac
                  ? '已关闭 guest UAC（重启 guest 后生效）：guest 内管理员应用不再弹出提权提示；风险是 guest 内任何已授权应用都可静默提权。默认关闭，请仅在 VM 场景下按需开启。'
                  : 'UAC 保持开启（默认）：遇到提权提示时 CUA 可能无法操作安全桌面，需要你通过「VM 可视化」窗口手动确认；开启本开关可关闭 guest UAC，让 CUA 可以走完提权流程，但会降低 guest 内提权防护。'),
              h('div', { className: 'cvm-field' },
                h('span', null, 'guest 时区'),
                h('select', {
                  className: 'cvm-select',
                  value: tzDraft.mode,
                  disabled: Boolean(guestBusy) || state.loading,
                  'data-cua-vm-timezone-mode': true,
                  onChange: (event) => {
                    const mode = event.target.value
                    setTzDraft((previous) => ({ ...previous, mode }))
                    if (mode === 'follow') void applyGuest({ timezone: { mode: 'follow', id: '' } }, '已设置 guest 时区跟随 host。')
                  },
                },
                  h('option', { value: 'follow' }, '跟随 host 时区'),
                  h('option', { value: 'custom' }, '自定义时区'),
                ),
              ),
              tzDraft.mode === 'custom'
                ? h('div', { className: 'cvm-field' },
                  h('input', {
                    className: 'cvm-input',
                    value: tzDraft.id,
                    placeholder: '例如 China Standard Time',
                    disabled: Boolean(guestBusy),
                    'data-cua-vm-timezone-id': true,
                    onChange: (event) => setTzDraft((previous) => ({ ...previous, id: event.target.value })),
                  }),
                  h(Button, {
                    size: 'sm',
                    variant: 'outline',
                    disabled: Boolean(guestBusy) || !tzDraft.id.trim(),
                    'data-cua-vm-timezone-apply': true,
                    onClick: () => void applyGuest({ timezone: { mode: 'custom', id: tzDraft.id.trim() } }, '已应用自定义 guest 时区。'),
                  }, '应用时区'),
                )
                : null,
              h('p', { className: 'cvm-hint' },
                '当前生效：' + (timezone?.mode === 'follow' ? '跟随 host 时区' : '自定义：' + (timezone?.id || '未设置')) +
                '。使用 Windows 时区 ID（如 China Standard Time、UTC、Tokyo Standard Time）；语言与输入法需在 guest 内手动设置，插件不自动修改。'),
              guestFeedback ? h('p', { className: 'cvm-feedback', 'data-tone': guestFeedback.tone, role: 'status' }, guestFeedback.text) : null,
            ),
        ),
        h('div', { className: 'cvm-display-card', 'data-cua-vm-shared': true },
          h('h3', { className: 'cvm-subheading' }, '共享文件夹（host ↔ guest）'),
          !data
            ? h('p', { className: 'cvm-hint' }, state.loading ? '正在读取共享文件夹设置…' : '共享文件夹需要插件 API 可用。')
            : h(React.Fragment, null,
              h('p', { className: 'cvm-display-hint' },
                '默认关闭；通过现有 SSH 密钥同步压缩包，不启用 SMB、不引入账号密码。只同步下方这两个目录，不暴露 host 其他文件。'),
              h('label', { className: 'cvm-switch' },
                h('input', {
                  type: 'checkbox',
                  checked: sharedFolder?.enabled === true,
                  disabled: Boolean(guestBusy) || state.loading,
                  'data-cua-vm-shared-toggle': true,
                  onChange: (event) => void applyGuest({ sharedFolder: { enabled: event.target.checked } }, event.target.checked ? '共享文件夹已启用。' : '共享文件夹已停用。', 'shared'),
                }),
                h('span', null, '启用共享文件夹（默认关闭）'),
              ),
              h('label', { className: 'cvm-switch' },
                h('input', {
                  type: 'checkbox',
                  checked: sharedFolder?.autoSyncIn === true,
                  disabled: Boolean(guestBusy) || sharedFolder?.enabled !== true || state.loading,
                  'data-cua-vm-shared-auto': true,
                  onChange: (event) => void applyGuest({ sharedFolder: { autoSyncIn: event.target.checked } }, event.target.checked ? '已开启 VM 就绪时自动同步 host→guest。' : '已关闭自动同步 host→guest。', 'shared'),
                }),
                h('span', null, '每次 CUA 通道就绪时自动同步 host→guest'),
              ),
              h('p', { className: 'cvm-hint' },
                'host：' + (sharedFolder?.hostDir || '…') + ' ↔ guest：' + (sharedFolder?.guestDir || 'C:\\cua-vm\\shared') +
                '。上传前把文件放到 host 目录，点「同步到 guest」；下载完成后点「从 guest 取回」。'),
              h('div', { className: 'cvm-actions' },
                h(Button, {
                  size: 'sm',
                  variant: 'outline',
                  disabled: sharedFolder?.enabled !== true || Boolean(sharedBusy) || state.loading,
                  'data-cua-vm-shared-in': true,
                  onClick: () => void syncShared('in'),
                }, sharedBusy === 'in' ? '正在同步到 guest…' : '同步到 guest'),
                h(Button, {
                  size: 'sm',
                  variant: 'outline',
                  disabled: sharedFolder?.enabled !== true || Boolean(sharedBusy) || state.loading,
                  'data-cua-vm-shared-out': true,
                  onClick: () => void syncShared('out'),
                }, sharedBusy === 'out' ? '正在从 guest 取回…' : '从 guest 取回'),
              ),
              sharedFolder?.last
                ? h('p', { className: 'cvm-hint' },
                  sharedFolder.last.ok
                    ? '最近同步成功（' + new Date(sharedFolder.last.at).toLocaleTimeString() + '，' + (sharedFolder.last.copiedFiles ?? 0) + ' 个文件，方向：' + (sharedFolder.last.direction === 'out' ? 'guest → host' : 'host → guest') + '）。'
                    : '最近同步失败：' + (sharedFolder.last.error || '未知错误'))
                : null,
              sharedFeedback ? h('p', { className: 'cvm-feedback', 'data-tone': sharedFeedback.tone, role: 'status' }, sharedFeedback.text) : null,
            ),
        ),
        h('div', { className: 'cvm-display-card', 'data-cua-vm-lifecycle': true },
          h('h3', { className: 'cvm-subheading' }, 'VM 生命周期'),
          !data
            ? h('p', { className: 'cvm-hint' }, state.loading ? '正在读取生命周期设置…' : '生命周期设置需要插件 API 可用。')
            : h(React.Fragment, null,
              h('div', { className: 'cvm-field' },
                h('span', null, '空闲自动关机'),
                h('select', {
                  className: 'cvm-select',
                  value: String(lifecycle?.idleShutdownMinutes ?? 0),
                  disabled: lifecycleBusy || state.loading,
                  'data-cua-vm-idle-select': true,
                  onChange: (event) => void applyLifecycle({ idleShutdownMinutes: Number(event.target.value) }),
                }, (guestSettings?.idleShutdownOptions || [{ value: 0, label: '不自动关机' }]).map((option) => h('option', { key: option.value, value: String(option.value) }, option.label))),
              ),
              h('label', { className: 'cvm-switch' },
                h('input', {
                  type: 'checkbox',
                  checked: lifecycle?.autoStart !== false,
                  disabled: lifecycleBusy || state.loading,
                  'data-cua-vm-autostart-toggle': true,
                  onChange: (event) => void applyLifecycle({ autoStart: event.target.checked }),
                }),
                h('span', null, '首次 CUA 调用自动启动 VM'),
              ),
              h('label', { className: 'cvm-switch' },
                h('input', {
                  type: 'checkbox',
                  checked: lifecycle?.shutdownOnDisable !== false,
                  disabled: lifecycleBusy || state.loading,
                  'data-cua-vm-shutdown-toggle': true,
                  onChange: (event) => void applyLifecycle({ shutdownOnDisable: event.target.checked }),
                }),
                h('span', null, '停用/卸载插件时关闭 VM'),
              ),
              h('p', { className: 'cvm-hint' },
                '改动即时生效并保存到 guest.json，优先于 profile 配置。空闲关机只会在没有 CUA 通道打开且超过设定时间后触发；需要长时间网页操作时可设为「不自动关机」。'),
              lifecycleFeedback ? h('p', { className: 'cvm-feedback', 'data-tone': lifecycleFeedback.tone, role: 'status' }, lifecycleFeedback.text) : null,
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
