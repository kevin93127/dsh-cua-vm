/**
 * dsh-cua-vm settings API + one-click setup entry.
 *
 * This companion plugin has no CUA service dependency, so the settings page and
 * "一键配置 CUA 虚拟机" button remain reachable even when the automatic
 * computer-use switch is off. It only registers HTTP routes when the DSH web
 * stack is present.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { VmLifecycle } from './lib/lifecycle.mjs'
import { resolveOptions } from './lib/defaults.mjs'
import { getShared } from './lib/shared.mjs'
import { listMonitors } from './lib/display.mjs'
import { DISPLAY_MODES, DISPLAY_SIZES, GUEST_RESOLUTIONS, displayFile, writeSavedDisplay, resolveGuestResolution } from './lib/display-config.mjs'
import { normalizeNetwork, writeSavedNetwork } from './lib/network-config.mjs'
import { normalizeGuestConfig, writeSavedGuestConfig, IDLE_SHUTDOWN_OPTIONS } from './lib/guest-config.mjs'

export const name = 'cua-vm-api'
export const inject = []

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const API_PATH = '/api/cua-vm'
const MAX_BODY = 256 * 1024
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const NETWORK_SCRIPT = path.join(PLUGIN_DIR, 'scripts', 'cua-vm-network.ps1')
const GUEST_SETTINGS_SCRIPT = path.join(PLUGIN_DIR, 'scripts', 'cua-vm-guest-settings.ps1')
const SHARED_FOLDER_SCRIPT = path.join(PLUGIN_DIR, 'scripts', 'cua-vm-shared-folder.ps1')
const execFileP = promisify(execFile)

function sshScriptArgs(o) {
  return [
    '-VmName', o.vm.name,
    '-SshHost', o.ssh.host, '-SshPort', String(o.ssh.port), '-SshUser', o.ssh.user,
    '-KeyFile', o.ssh.keyFile, '-KnownHostsFile', o.ssh.knownHostsFile,
    '-SshExe', o.ssh.sshPath ?? 'C:\\Windows\\System32\\OpenSSH\\ssh.exe',
  ]
}

async function runPowerShellFile(scriptPath, args) {
  let stdout = ''
  try {
    ({ stdout } = await execFileP(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args], { timeout: 120000, windowsHide: true, maxBuffer: 256 * 1024, encoding: 'utf8' }))
  } catch (error) {
    stdout = String(error?.stdout ?? '')
    if (!stdout.trim()) throw new Error(String(error?.stderr || error?.message || error).trim().slice(0, 500))
  }
  const lines = String(stdout).split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith('{'))
  const last = lines.pop()
  if (!last) throw new Error('helper script returned no JSON')
  try { return JSON.parse(last) } catch { throw new Error('helper script returned invalid JSON: ' + last.slice(0, 300)) }
}

async function runGuestSettingsScript(runtime, action, extraArgs = []) {
  const o = runtime.options
  return runPowerShellFile(GUEST_SETTINGS_SCRIPT, ['-Action', action, ...sshScriptArgs(o), ...extraArgs])
}

async function runSharedFolderScript(runtime, action) {
  const o = runtime.options
  return runPowerShellFile(SHARED_FOLDER_SCRIPT, ['-Action', action, '-SharedDir', path.join(o.stateDir, 'shared'), ...sshScriptArgs(o)])
}

async function runNetworkScript(runtime, action, network) {
  const o = runtime.options
  const args = [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', NETWORK_SCRIPT,
    '-Action', action, ...sshScriptArgs(o),
    '-Gateway', network.gateway, '-Dns', network.dns.join(','),
    '-ProxyMode', network.proxy?.mode ?? 'direct',
    '-ProxyHost', network.proxy?.host ?? '',
    '-ProxyPort', String(network.proxy?.port ?? 0),
  ]
  let stdout = ''
  try {
    ({ stdout } = await execFileP(POWERSHELL, args, { timeout: 120000, windowsHide: true, maxBuffer: 256 * 1024, encoding: 'utf8' }))
  } catch (error) {
    stdout = String(error?.stdout ?? '')
    if (!stdout.trim()) throw new Error(String(error?.stderr || error?.message || error).trim().slice(0, 500))
  }
  const lines = String(stdout).split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith('{'))
  const last = lines.pop()
  if (!last) throw new Error('network script returned no JSON')
  try { return JSON.parse(last) } catch { throw new Error('network script returned invalid JSON: ' + last.slice(0, 300)) }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) { reject(Object.assign(new Error('请求体过大'), { status: 413 })); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw.trim() === '' ? {} : JSON.parse(raw))
      } catch (error) { reject(Object.assign(new Error('请求体不是有效 JSON: ' + error.message), { status: 400 })) }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, payload) {
  if (res.headersSent) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(JSON.stringify(payload))
}

function sameOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return true
  try { return new URL(origin).host === req.headers.host } catch { return false }
}

function setupPrompt(o, extras = {}) {
  const guide = path.join(PLUGIN_DIR, 'docs', 'SETUP.zh.md')
  const doctor = path.join(PLUGIN_DIR, 'scripts', 'cua-vm-doctor.ps1')
  const networkScript = path.join(PLUGIN_DIR, 'scripts', 'cua-vm-network.ps1')
  const guestSettingsScript = path.join(PLUGIN_DIR, 'scripts', 'cua-vm-guest-settings.ps1')
  const internet = o.network?.internet === true
  const uacOff = o.guestSettings?.disableUac === true
  const guestResolution = extras.guestResolution ?? resolveGuestResolution(o.display ?? {}, [])
  const sshCommon = `-VmName "${o.vm.name}" -SshHost "${o.ssh.host}" -SshUser "${o.ssh.user}" -KeyFile "${o.ssh.keyFile}" -KnownHostsFile "${o.ssh.knownHostsFile}"`
  const doctorTail = [
    internet ? '-Internet' : '',
    `-GuestResolution "${guestResolution.width}x${guestResolution.height}"`,
    uacOff ? '-ExpectUacOff' : '',
  ].filter(Boolean).join(' ')
  return [
    '这是一次由 DSH「CUA 虚拟机」插件一键配置按钮启动的配置会话。请直接执行，不要只给用户操作手册。',
    '',
    '先做两件事：',
    `1. 读取配置指南：${guide}`,
    `2. 运行只读体检脚本：powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${doctor}" ${sshCommon} ${doctorTail}`,
    '',
    '背景与目标：',
    '- 本插件把 DSH 的自动电脑操作（CUA）限定在独立 Windows 10/11 Hyper-V 虚拟机内。宿主机的鼠标、键盘、前台窗口和剪贴板不受 CUA 操作影响。',
    `- 目标 VM 名称：${o.vm.name}；guest 用户：${o.ssh.user}；SSH 地址：${o.ssh.host}:${o.ssh.port}；guest 工具目录：C:\\cua-vm。`,
    `- 状态与文件目录：${o.stateDir}；本配置会话工作目录：${path.join(o.stateDir, 'setup-workspace')}。`,
    '- 你只使用宿主机终端 / 文件 / PowerShell 工具来完成配置。不要调用 cua 或 cua_run_code 来配置；不要把 CUA 目标改回宿主机。',
    '- 所有操作必须幂等（可重复运行）；在动手前先读指南并运行体检；只补齐体检报告指出的缺失项。',
    '- 涉及启用 Hyper-V、重启、下载 ISO、安装 guest 或修改宿主系统设置时，先说明影响，等待用户明确同意。不要静默重启，不要静默下载大文件。',
    '- guest 目前的自动登录、OpenSSH、内部 vSwitch、agent 等安装步骤见配置指南。若指南中的自动脚本不可用或失败，明确报告已完成项、失败项和下一步。',
    '- 完成后再次运行体检；把结果写到工作目录的 `setup-report.md`，并用简短中文总结：已就绪 / 仍需什么。若已就绪，告诉用户回到「CUA 虚拟机」设置页点「刷新状态」或等待十秒钟即可。',
    '',
    ...(o.display?.visible === true
      ? ['- 已启用「VM 可视化」：guest 需设置 `DisableEnhancedSessionConsoleConnection=1`（基本会话）并重启 guest，VMConnect 才能显示与 agent 相同的 console 会话。体检会给出 guest.basicSession 检查结果。']
      : []),
    `- guest 分辨率目标：${guestResolution.width}×${guestResolution.height}（${guestResolution.source === 'manual' ? '用户在设置页手动选择' : guestResolution.source === 'auto-secondary' ? '按窗口模式自动跟随副屏' : '自动默认 16:9'}）。体检项 guest.resolution 必须通过；不符时运行下面的幂等命令后重跑体检：`,
    `  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${guestSettingsScript}" -Action set-resolution -Width ${guestResolution.width} -Height ${guestResolution.height} ${sshCommon}`,
    ...(uacOff
      ? [
        '- 用户已打开「关闭 guest UAC」开关：体检 guest.uac 应为 EnableLUA=0。若仍为 1，说明需要重启 guest 才生效；先向用户说明影响并取得明确同意后再重启 guest，随后重跑体检。不要擅自把 UAC 改回开启。',
        `  若需重新应用：powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${guestSettingsScript}" -Action set-uac -EnableLUA 0 ${sshCommon}`,
      ]
      : []),
    ...(internet
      ? [
        '- 用户已在设置页打开「允许 VM 访问互联网（NAT）」开关，开关已立即应用过一次；请把联网状态纳入本次体检与修复：',
        `  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${networkScript}" -Action enable -VmName "${o.vm.name}" -SshHost "${o.ssh.host}" -SshUser "${o.ssh.user}" -KeyFile "${o.ssh.keyFile}" -KnownHostsFile "${o.ssh.knownHostsFile}" -Gateway "${o.network.gateway}" -Dns "${o.network.dns.join(',')}"`,
        '- 体检的 host.networkNat / guest.defaultGateway / guest.dns / guest.internet 必须通过；不通过时先运行上面的幂等 enable 命令（会创建宿主 WinNAT DSH-CUA-NAT 并设置 guest 网关/DNS），再重跑完整体检。',
        '- 开启联网会削弱 host-only 网络隔离；这是用户在设置页开关中明确开启的，请保持联网开启，不要擅自改回 host-only。',
      ]
      : [
        '- 用户未开启 VM 联网：本次保持 host-only，不要配置 NAT、默认网关或 DNS；如果用户要求联网，请说明可在设置页打开「允许 VM 访问互联网（NAT）」开关（开关立即生效），然后再配置。',
      ]),
    '重要：用户说「一键配置」不代表允许你静默扩权。缺少管理员权限、需要重启、缺少 Windows 10/11 ISO 授权、guest 锁屏等都需要如实说明并让用户决定。',
  ].join('\n')
}

async function startSetupSession(scope, runtime) {
  const o = runtime.shared.options ?? runtime.ownOptions
  const setupDir = path.join(o.stateDir, 'setup-workspace')
  fs.mkdirSync(setupDir, { recursive: true })
  let guestResolution = resolveGuestResolution(o.display ?? {}, [])
  try {
    const monitorsResult = await getMonitors(runtime)
    guestResolution = resolveGuestResolution(o.display ?? {}, monitorsResult.monitors ?? [])
  } catch (error) { runtime.log('setup guest resolution lookup failed: ' + error.message) }
  const created = await scope.sessionController.create({ cwd: setupDir })
  const sessionId = created.sessionId
  let renamed = false
  try { await scope.sessionController.rename({ sessionId, title: '配置 CUA 虚拟机' }); renamed = true } catch (error) {
    runtime.log('setup session rename failed: ' + error.message)
  }
  const prompt = setupPrompt(o, { guestResolution })
  fs.writeFileSync(path.join(setupDir, 'last-setup-prompt.md'), prompt)
  await scope.sessionController.prompt({
    requestId: randomUUID(),
    sessionId,
    mode: 'queue',
    content: [{ type: 'text', text: prompt }],
    clientTimeZone: 'Asia/Shanghai',
  }, AbortSignal.timeout(30000))
  runtime.shared.lastSetupSession = { sessionId, at: Date.now(), renamed }
  runtime.log(`setup session created: ${sessionId}`)
  return { sessionId, renamed }
}

async function describeStatus(runtime) {
  const shared = runtime.shared
  const lifecycle = runtime.getLifecycle()
  if (typeof shared.checkGate === 'function') {
    try { await shared.checkGate() } catch (error) { runtime.log('gate check failed: ' + error.message) }
  }
  let last = shared.lastState
  if (!last || Date.now() - (last.at ?? 0) > 3000) {
    try { last = { ...(await lifecycle.getState()), at: Date.now() }; shared.lastState = last } catch (error) { last = { state: 'Error', error: error.message, at: Date.now() } }
  }
  let agentReachable = null
  if (last.state === 'Running') {
    try { agentReachable = await lifecycle.ping(8000) } catch { agentReachable = false }
  }
  const enabled = shared.providerActive || runtime.apiEnabled
  const installed = shared.installed === true && shared.providerActive === true
  let status = 'unknown'
  let message = ''
  if (last.state === 'NotFound') { status = 'not-configured'; message = `未找到 VM "${runtime.options.vm.name}"，尚未完成配置。` }
  else if (last.state === 'Error') { status = 'unavailable'; message = `无法访问 Hyper-V 或 VM：${String(last.error ?? '未知错误').slice(0, 400)}` }
  else if (last.state === 'Running' && agentReachable) { status = 'ready'; message = 'VM 正在运行，guest agent 可达。' }
  else if (last.state === 'Running') { status = 'vm-running-agent-unreachable'; message = 'VM 正在运行，但 guest agent / SSH 尚未就绪（可能仍在启动，或 guest 已锁屏）。' }
  else if (['Off', 'Saved', 'Paused', 'Suspended'].includes(last.state)) { status = 'ready-off'; message = `VM 当前为 ${last.state}；首次 CUA 调用时会自动启动。` }
  else { status = 'unknown'; message = `VM 状态：${last.state}` }
  if (!enabled) {
    const vmPart = ['Off', 'Saved', 'Paused', 'Suspended'].includes(last.state)
      ? `VM 当前为 ${last.state}；`
      : message ? message.replace(/。$/, '；') : ''
    message = vmPart + '内置「自动电脑操作」开关未开启，CUA 工具不会挂载。'
  } else if (status === 'ready' || status === 'ready-off') {
    if (installed) message += ' CUA provider 已挂载。'
    else if (shared.lastError) message += ' CUA provider 未挂载：' + shared.lastError
  }
  const monitorsResult = await getMonitors(runtime)
  const monitors = monitorsResult.monitors
  const secondaries = monitors.filter((monitor) => !monitor.primary)
  const recommendedMode = secondaries.length > 0 ? 'secondary' : 'bottom-right'
  const rawDisplay = runtime.options.display ?? {}
  let effectiveMode = rawDisplay.mode ?? recommendedMode
  if (effectiveMode === 'secondary' && secondaries.length === 0) effectiveMode = recommendedMode
  let effectiveSecondary = rawDisplay.secondaryScreen ?? null
  if (effectiveMode === 'secondary' && (!effectiveSecondary || !secondaries.some((monitor) => monitor.id === effectiveSecondary))) {
    effectiveSecondary = secondaries[0]?.id ?? null
  }
  const display = {
    visible: rawDisplay.visible === true,
    mode: effectiveMode,
    size: rawDisplay.size ?? 'medium',
    secondaryScreen: effectiveSecondary,
    margin: rawDisplay.margin ?? 16,
    alwaysOnTop: rawDisplay.alwaysOnTop !== false,
    guestResolution: rawDisplay.guestResolution ?? 'auto',
    guestResolutionOptions: GUEST_RESOLUTIONS,
    effectiveGuestResolution: resolveGuestResolution({ ...rawDisplay, visible: rawDisplay.visible === true, mode: effectiveMode, secondaryScreen: effectiveSecondary }, monitors),
    guestDisplay: shared.guestDisplayState ?? null,
    recommendedMode,
    saved: fs.existsSync(displayFile(runtime.options.stateDir)),
    monitors,
    sizes: DISPLAY_SIZES,
    monitorsError: monitorsResult.ok ? null : (monitorsResult.error ?? null),
    window: shared.display?.last ?? null,
  }
  const networkConfig = normalizeNetwork(runtime.options.network ?? {})
  const network = {
    internet: networkConfig.internet === true,
    gateway: networkConfig.gateway,
    dns: networkConfig.dns,
    proxy: networkConfig.proxy,
    last: shared.networkState ?? null,
  }
  const guestConfig = normalizeGuestConfig(runtime.options.guestSettings ?? {})
  const guestSettings = {
    timezone: guestConfig.timezone,
    disableUac: guestConfig.disableUac,
    sharedFolder: {
      enabled: guestConfig.sharedFolder.enabled,
      autoSyncIn: guestConfig.sharedFolder.autoSyncIn,
      hostDir: path.join(runtime.options.stateDir, 'shared'),
      guestDir: 'C:\\cua-vm\\shared',
      last: shared.sharedFolderState ?? null,
    },
    lifecycle: {
      idleShutdownMinutes: runtime.options.lifecycle?.idleShutdownMinutes ?? 0,
      autoStart: runtime.options.vm?.autoStart !== false,
      shutdownOnDisable: runtime.options.lifecycle?.shutdownOnDisable !== false,
    },
    idleShutdownOptions: IDLE_SHUTDOWN_OPTIONS,
    last: shared.guestSettingsState ?? null,
  }
  return {
    status,
    message,
    vm: { name: runtime.options.vm.name, state: last.state, error: last.error },
    agentReachable,
    cua: {
      enabled,
      installed,
      lastError: shared.lastError ?? null,
      checkedAt: shared.checkedAt ?? null,
      installedAt: shared.installedAt ?? null,
    },
    ssh: { host: runtime.options.ssh.host, port: runtime.options.ssh.port, user: runtime.options.ssh.user },
    lastSetupSession: shared.lastSetupSession ?? null,
    proto: shared.proto?.state?.() ?? null,
    display,
    network,
    guestSettings,
    pluginDir: PLUGIN_DIR,
    stateDir: runtime.options.stateDir,
  }
}

async function getMonitors(runtime) {
  if (runtime.monitorsCache && Date.now() - runtime.monitorsCache.at < 5000) return runtime.monitorsCache.value
  const value = await listMonitors()
  runtime.monitorsCache = { at: Date.now(), value }
  return value
}

async function applyGuestDisplay(runtime, display, monitors) {
  const effective = resolveGuestResolution({ ...display, visible: display.visible === true }, monitors)
  const base = { width: effective.width, height: effective.height, source: effective.source, at: Date.now() }
  try {
    const result = await runGuestSettingsScript(runtime, 'set-resolution', ['-Width', String(effective.width), '-Height', String(effective.height)])
    if (result?.ok !== true) throw new Error(result?.error || result?.guest?.error || 'guest resolution change failed')
    runtime.shared.guestDisplayState = { ...base, ok: true, actual: result.guest?.actual ?? null }
    runtime.log(`guest resolution applied: ${effective.width}x${effective.height} (${effective.source})`)
  } catch (error) {
    const detail = String(error?.message ?? error).slice(0, 300)
    runtime.shared.guestDisplayState = { ...base, ok: false, error: detail }
    runtime.log(`guest resolution apply failed: ${detail}`)
  }
  return runtime.shared.guestDisplayState
}

async function ensureGuestResolution(runtime) {
  const monitorsResult = await getMonitors(runtime)
  const target = resolveGuestResolution({ ...(runtime.options.display ?? {}), visible: runtime.options.display?.visible === true }, monitorsResult.monitors ?? [])
  const previous = runtime.shared.guestDisplayState
  if (previous?.ok === true && previous.width === target.width && previous.height === target.height && Date.now() - (previous.at ?? 0) < 300000) return { ...previous, changed: false }
  const applied = await applyGuestDisplay(runtime, runtime.options.display ?? {}, monitorsResult.monitors ?? [])
  return { ...applied, changed: true }
}

async function saveDisplay(runtime, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('display 参数缺失或格式错误'), { status: 400 })
  }
  const monitorsResult = await getMonitors(runtime)
  if (!monitorsResult.ok) throw Object.assign(new Error('无法检测宿主显示器：' + (monitorsResult.error ?? '未知错误')), { status: 500 })
  const secondaries = monitorsResult.monitors.filter((monitor) => !monitor.primary)
  const current = runtime.options.display ?? {}
  const next = { ...current }
  for (const key of ['visible', 'mode', 'size', 'secondaryScreen', 'margin', 'alwaysOnTop']) {
    if (Object.hasOwn(input, key)) next[key] = input[key]
  }
  if (Object.hasOwn(input, 'guestResolution')) {
    if (!Object.hasOwn(GUEST_RESOLUTIONS, input.guestResolution)) {
      throw Object.assign(new Error('未知的 guest 分辨率：' + String(input.guestResolution)), { status: 400 })
    }
    next.guestResolution = input.guestResolution
  }
  next.visible = next.visible === true
  if (next.mode != null && !DISPLAY_MODES.includes(next.mode)) {
    throw Object.assign(new Error('未知的显示模式：' + String(next.mode)), { status: 400 })
  }
  if (next.size != null && !Object.hasOwn(DISPLAY_SIZES, next.size)) {
    throw Object.assign(new Error('未知的窗口规格：' + String(next.size)), { status: 400 })
  }
  if (next.visible && !next.mode) next.mode = secondaries.length > 0 ? 'secondary' : 'bottom-right'
  if (next.mode === 'secondary') {
    if (secondaries.length === 0) {
      if (next.visible) throw Object.assign(new Error('未检测到副屏，无法使用「适配副屏」；请改用右下角或左下角模式。'), { status: 400 })
      next.mode = null
      next.secondaryScreen = null
    } else {
      const chosen = secondaries.find((monitor) => monitor.id === next.secondaryScreen)
      next.secondaryScreen = chosen ? chosen.id : secondaries[0].id
    }
  }
  const saved = writeSavedDisplay(runtime.options.stateDir, next)
  runtime.ownOptions.display = saved
  if (runtime.shared.options) runtime.shared.options.display = saved
  if (runtime.shared.display?.applySettings) {
    try { await runtime.shared.display.applySettings(saved) } catch (error) { runtime.log('apply display settings failed: ' + error.message) }
  }
  await applyGuestDisplay(runtime, saved, monitorsResult.monitors)
  // VMConnect resizes itself when the guest resolution changes; re-apply the
  // target rect afterwards so mode switches stay on the intended monitor.
  if (saved.visible && runtime.shared.display?.ensureVisible) {
    try { await runtime.shared.display.ensureVisible({ reposition: true }) } catch (error) { runtime.log('display relayout after guest resolution failed: ' + error.message) }
  }
  return saved
}

async function saveNetwork(runtime, input) {
  const current = normalizeNetwork(runtime.options.network ?? {})
  const patch = typeof input === 'boolean' ? { internet: input } : (input ?? {})
  if (patch.internet !== undefined && typeof patch.internet !== 'boolean') throw Object.assign(new Error('enabled 必须为布尔值'), { status: 400 })
  const next = normalizeNetwork({
    ...current,
    ...(patch.internet !== undefined ? { internet: patch.internet } : {}),
    proxy: patch.proxy && typeof patch.proxy === 'object' ? { ...current.proxy, ...patch.proxy } : current.proxy,
  })
  if (next.proxy.mode === 'custom' && (!next.proxy.host || !next.proxy.port)) {
    throw Object.assign(new Error('自定义代理需要填写代理主机与 1-65535 端口'), { status: 400 })
  }
  const action = next.internet ? 'enable' : 'disable'
  runtime.log(`network ${action} requested from settings page`)
  let result
  try {
    result = await runNetworkScript(runtime, action, next)
  } catch (error) {
    const detail = String(error?.message ?? error).slice(0, 500)
    runtime.shared.networkState = { ok: false, action, internet: next.internet, error: detail, at: Date.now() }
    runtime.log(`network ${action} failed: ${detail}`)
    throw Object.assign(new Error(detail), { status: 500 })
  }
  if (result?.ok !== true) {
    const detail = String(result?.error || result?.guest?.internet?.error || result?.guest?.error || 'network action failed').slice(0, 500)
    runtime.shared.networkState = { ok: false, action, internet: next.internet, error: detail, at: Date.now() }
    runtime.log(`network ${action} failed: ${detail}`)
    throw Object.assign(new Error(detail), { status: 500 })
  }
  const saved = writeSavedNetwork(runtime.options.stateDir, next)
  runtime.ownOptions.network = saved
  if (runtime.shared.options) runtime.shared.options.network = saved
  runtime.shared.networkState = {
    ok: true,
    action,
    internet: saved.internet,
    at: Date.now(),
    nat: result?.nat?.present === true,
    gateway: saved.gateway,
    dns: saved.dns,
    proxy: saved.proxy,
  }
  runtime.log('network settings updated from settings page: ' + JSON.stringify(saved))
  return { saved, result }
}

function readEffectiveGuestSettings(runtime) {
  const guest = normalizeGuestConfig(runtime.options.guestSettings ?? {})
  return {
    ...guest,
    lifecycle: {
      idleShutdownMinutes: runtime.options.lifecycle?.idleShutdownMinutes ?? 0,
      autoStart: runtime.options.vm?.autoStart !== false,
      shutdownOnDisable: runtime.options.lifecycle?.shutdownOnDisable !== false,
    },
  }
}

function storeGuestSettings(runtime, next) {
  const saved = writeSavedGuestConfig(runtime.options.stateDir, next)
  const guestSettings = { timezone: saved.timezone, disableUac: saved.disableUac, sharedFolder: saved.sharedFolder }
  runtime.ownOptions.guestSettings = guestSettings
  runtime.ownOptions.lifecycle = { idleShutdownMinutes: saved.lifecycle.idleShutdownMinutes, shutdownOnDisable: saved.lifecycle.shutdownOnDisable }
  runtime.ownOptions.vm.autoStart = saved.lifecycle.autoStart
  if (runtime.shared.options) {
    runtime.shared.options.guestSettings = guestSettings
    runtime.shared.options.lifecycle = runtime.ownOptions.lifecycle
    runtime.shared.options.vm.autoStart = saved.lifecycle.autoStart
  }
  runtime.shared.lifecycle?.applySettings?.(saved.lifecycle)
  return saved
}

async function saveGuestSettings(runtime, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw Object.assign(new Error('settings 参数缺失或格式错误'), { status: 400 })
  const current = readEffectiveGuestSettings(runtime)
  const next = normalizeGuestConfig({
    timezone: patch.timezone && typeof patch.timezone === 'object' ? { ...current.timezone, ...patch.timezone } : current.timezone,
    disableUac: typeof patch.disableUac === 'boolean' ? patch.disableUac : current.disableUac,
    sharedFolder: patch.sharedFolder && typeof patch.sharedFolder === 'object' ? { ...current.sharedFolder, ...patch.sharedFolder } : current.sharedFolder,
    lifecycle: patch.lifecycle && typeof patch.lifecycle === 'object' ? { ...current.lifecycle, ...patch.lifecycle } : current.lifecycle,
  })
  if (next.timezone.mode === 'custom' && !next.timezone.id) throw Object.assign(new Error('自定义时区需要填写 Windows 时区 ID'), { status: 400 })
  if (patch.lifecycle && (!Number.isInteger(Number(patch.lifecycle.idleShutdownMinutes)) || Number(patch.lifecycle.idleShutdownMinutes) < 0) && Object.hasOwn(patch.lifecycle, 'idleShutdownMinutes')) {
    throw Object.assign(new Error('空闲自动关机时间必须是非负整数分钟'), { status: 400 })
  }

  let timezoneResult = null
  if (patch.timezone && (next.timezone.mode !== current.timezone.mode || next.timezone.id !== current.timezone.id)) {
    const target = next.timezone.mode === 'follow' ? 'host' : next.timezone.id
    const result = await runGuestSettingsScript(runtime, 'set-timezone', ['-TimezoneId', target])
    if (result?.ok !== true) {
      const detail = String(result?.error || result?.guest?.error || 'guest timezone change failed').slice(0, 400)
      throw Object.assign(new Error('设置时区失败：' + detail), { status: 500 })
    }
    timezoneResult = result.guest ?? null
  }

  let uacResult = null
  if (typeof patch.disableUac === 'boolean' && next.disableUac !== current.disableUac) {
    const result = await runGuestSettingsScript(runtime, 'set-uac', ['-EnableLUA', next.disableUac ? '0' : '1'])
    if (result?.ok !== true) {
      const detail = String(result?.error || result?.guest?.error || 'guest UAC change failed').slice(0, 400)
      throw Object.assign(new Error('设置 guest UAC 失败：' + detail), { status: 500 })
    }
    uacResult = result.guest ?? null
  }

  if (next.sharedFolder.enabled) fs.mkdirSync(path.join(runtime.options.stateDir, 'shared'), { recursive: true })
  const saved = storeGuestSettings(runtime, next)
  const needsReboot = uacResult?.needsReboot === true
  runtime.shared.guestSettingsState = {
    ok: true,
    at: Date.now(),
    changed: Object.keys(patch),
    needsReboot,
    timezone: timezoneResult,
    uac: uacResult,
  }
  return {
    saved: { timezone: saved.timezone, disableUac: saved.disableUac, sharedFolder: saved.sharedFolder, lifecycle: saved.lifecycle },
    needsReboot,
    timezoneResult,
    uacResult,
  }
}

async function syncSharedFolder(runtime, direction) {
  const current = readEffectiveGuestSettings(runtime)
  if (!current.sharedFolder.enabled) throw Object.assign(new Error('共享文件夹未启用'), { status: 400 })
  const action = direction === 'out' ? 'sync-out' : 'sync-in'
  runtime.log(`shared folder ${action} requested from settings page`)
  let result
  try {
    result = await runSharedFolderScript(runtime, action)
  } catch (error) {
    const detail = String(error?.message ?? error).slice(0, 400)
    runtime.shared.sharedFolderState = { ok: false, direction, error: detail, at: Date.now() }
    throw Object.assign(new Error(detail), { status: 500 })
  }
  if (result?.ok !== true) {
    const detail = String(result?.error || 'shared folder sync failed').slice(0, 400)
    runtime.shared.sharedFolderState = { ok: false, direction, error: detail, at: Date.now() }
    throw Object.assign(new Error(detail), { status: 500 })
  }
  runtime.shared.sharedFolderState = {
    ok: true,
    direction,
    at: Date.now(),
    copiedFiles: result.copiedFiles ?? 0,
    hostDir: result.hostDir ?? null,
    guestDir: result.guestDir ?? null,
  }
  runtime.log(`shared folder ${action} ok: ${runtime.shared.sharedFolderState.copiedFiles} files`)
  return runtime.shared.sharedFolderState
}

async function autoSyncShared(runtime) {
  const current = readEffectiveGuestSettings(runtime)
  if (!current.sharedFolder.enabled || !current.sharedFolder.autoSyncIn) return null
  try { return await syncSharedFolder(runtime, 'in') } catch (error) {
    runtime.log('auto shared-folder sync failed: ' + error.message)
    return null
  }
}

function registerApi(scope, runtime) {
  runtime.shared.ensureGuestResolution = () => ensureGuestResolution(runtime)
  runtime.shared.autoSyncShared = () => autoSyncShared(runtime)
  scope.effect(() => scope.webServer.register({
    kind: 'exact',
    path: API_PATH,
    handler: async (req, res) => {
      try {
        const admission = scope.connection.admit(req)
        if (admission?.rejection !== undefined) { res.statusCode = admission.rejection; res.end(); return }
        if (!sameOrigin(req)) return sendJson(res, 403, { error: '跨源请求被拒绝' })
        const url = new URL(req.url ?? '/', 'http://localhost')
        if (req.method === 'GET' && (url.pathname === API_PATH || url.pathname === API_PATH + '/status')) {
          return sendJson(res, 200, await describeStatus(runtime))
        }
        if (req.method === 'POST' && (url.pathname === API_PATH || url.pathname === API_PATH + '/action')) {
          const contentType = String(req.headers['content-type'] ?? '').toLowerCase()
          if (!contentType.startsWith('application/json')) return sendJson(res, 415, { error: 'Content-Type 必须为 application/json' })
          const body = await readJsonBody(req)
          if (body?.action === 'recheck') {
            runtime.log('recheck requested from settings page')
            return sendJson(res, 200, await describeStatus(runtime))
          }
          if (body?.action === 'start-setup') {
            runtime.log('one-click setup requested from settings page')
            const result = await startSetupSession(scope, runtime)
            return sendJson(res, 200, { ok: true, ...result })
          }
          if (body?.action === 'host-proto-session') {
            const dir = path.join(runtime.options.stateDir, 'proto-workspace')
            fs.mkdirSync(dir, { recursive: true })
            const created = await scope.sessionController.create({ cwd: dir })
            await scope.sessionController.prompt({
              requestId: randomUUID(), sessionId: created.sessionId, mode: 'queue',
              content: [{ type: 'text', text: String(body.prompt ?? '') }], clientTimeZone: 'Asia/Shanghai',
            }, AbortSignal.timeout(30000))
            return sendJson(res, 200, { ok: true, sessionId: created.sessionId })
          }
          if (body?.action === 'host-proto-read') {
            try {
              const state = await scope.sessionController.state({ sessionId: body.sessionId }, AbortSignal.timeout(15000))
              const events = await scope.sessionController.events({ address: { kind: 'session', sessionId: body.sessionId }, maxMessages: 100 }, AbortSignal.timeout(15000))
              return sendJson(res, 200, { ok: true, state, events })
            } catch (error) {
              return sendJson(res, 500, { ok: false, error: error?.message ?? String(error) })
            }
          }
          if (body?.action === 'host-proto') {
            if (!['host', 'vm'].includes(body.target)) return sendJson(res, 400, { error: 'target must be host|vm' })
            try {
              const proto = await runtime.shared.proto.switchTo(body.target)
              return sendJson(res, 200, { ok: true, proto, ...(await describeStatus(runtime)) })
            } catch (error) {
              runtime.log('host-proto switch failed: ' + (error?.stack || error))
              return sendJson(res, 500, { error: error?.message ?? String(error), proto: runtime.shared.proto?.state?.() ?? null })
            }
          }
          if (body?.action === 'set-display') {
            runtime.log('display settings updated from settings page: ' + JSON.stringify(await saveDisplay(runtime, body.display)))
            return sendJson(res, 200, { ok: true, ...(await describeStatus(runtime)) })
          }
          if (body?.action === 'set-network') {
            if (typeof body.enabled !== 'boolean' && !(body.proxy && typeof body.proxy === 'object')) {
              return sendJson(res, 400, { error: 'enabled 必须为布尔值，或提供 proxy 配置' })
            }
            await saveNetwork(runtime, {
              ...(typeof body.enabled === 'boolean' ? { internet: body.enabled } : {}),
              ...(body.proxy && typeof body.proxy === 'object' ? { proxy: body.proxy } : {}),
            })
            return sendJson(res, 200, { ok: true, ...(await describeStatus(runtime)) })
          }
          if (body?.action === 'set-guest-settings') {
            const result = await saveGuestSettings(runtime, body.settings ?? {})
            return sendJson(res, 200, { ok: true, guestResult: result, ...(await describeStatus(runtime)) })
          }
          if (body?.action === 'shared-folder') {
            if (!['in', 'out'].includes(body.direction)) return sendJson(res, 400, { error: 'direction 必须为 in 或 out' })
            const sharedResult = await syncSharedFolder(runtime, body.direction)
            return sendJson(res, 200, { ok: true, sharedResult, ...(await describeStatus(runtime)) })
          }
          return sendJson(res, 400, { error: '未知 action；支持 start-setup / recheck / set-display / set-network / set-guest-settings / shared-folder' })
        }
        return sendJson(res, 404, { error: 'not found' })
      } catch (error) {
        runtime.log('api error: ' + (error?.stack || error?.message || String(error)))
        return sendJson(res, Number.isInteger(error?.status) ? error.status : 500, { error: error?.message ?? String(error) })
      }
    },
  }), 'cua-vm: HTTP API')
}

export async function apply(ctx, rawConfig = {}) {
  const shared = getShared()
  const ownOptions = resolveOptions(rawConfig ?? {})
  fs.mkdirSync(ownOptions.stateDir, { recursive: true })
  let ownLifecycle = null
  const runtime = {
    shared,
    ownOptions,
    apiEnabled: false,
    log(message) {
      const file = shared.options?.logFile ?? ownOptions.logFile
      const line = `${new Date().toISOString()} [info] [api] ${message}`
      try { fs.appendFileSync(file, line + '\n') } catch {}
      try { console.log(line) } catch {}
    },
    get options() { return shared.options ?? ownOptions },
    getLifecycle() {
      if (shared.lifecycle) return shared.lifecycle
      if (!ownLifecycle) ownLifecycle = new VmLifecycle({ ...ownOptions, log: (m) => runtime.log(m) })
      return ownLifecycle
    },
  }

  // Track ui-cua's enable switch without making the API depend on it.
  ctx.inject(['cuaEnabled'], (scope) => {
    runtime.apiEnabled = true
    scope.effect(() => () => { runtime.apiEnabled = false }, 'cua-vm-api: enabled flag')
  })

  // Only mount the HTTP API when the DSH web stack is composed.
  ctx.inject(['webServer', 'connection', 'connection.authentication', 'sessionController'], (scope) => {
    registerApi(scope, runtime)
  })
}
