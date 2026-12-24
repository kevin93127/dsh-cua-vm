/**
 * dsh-cua-vm — CUA provider plugin.
 *
 * This plugin is injected only while `ui-cua` is enabled. It installs the
 * shared CUA tools against the VM-backed CuaBackend after the VM gate passes.
 * If the VM is not configured/available it stays silent (no tools, no host
 * fallback) and polls for the setup Session to make the VM available.
 *
 * The always-on settings page API lives in ./api.mjs and talks to this plugin
 * through lib/shared.mjs.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { VmLifecycle } from './lib/lifecycle.mjs'
import { VmDisplay } from './lib/display.mjs'
import { SshChannel } from './lib/ssh-channel.mjs'
import { buildGuidance, DEFAULT_INPUT_GAP } from './lib/guidance.mjs'
import { resolveOptions } from './lib/defaults.mjs'
import { getShared } from './lib/shared.mjs'
import { normalizeCuaMode, readSavedCuaMode, writeSavedCuaMode } from './lib/cua-mode.mjs'

export const name = 'cua-vm'
export const inject = ['tools', 'systemPrompt', 'subprocess', 'agents']

function findAppAsar() {
  const candidates = []
  if (process.env.DSH_APP_ASAR?.trim()) candidates.push(process.env.DSH_APP_ASAR.trim())
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'app.asar'))
  candidates.push(path.join(path.dirname(process.execPath), 'resources', 'app.asar'))
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'node_modules', '@deepseek-ai', 'dsh-cua', 'lib', 'index.js'))) return candidate
  }
  return undefined
}

const appAsar = findAppAsar()
if (!appAsar) throw new Error('dsh-cua-vm: 找不到 DSH 安装资源 app.asar；请通过 DSH Desktop 或含桌面资源的 CLI 加载本插件。')

async function importFromAsar(...parts) {
  return import(pathToFileURL(path.join(appAsar, 'node_modules', '@deepseek-ai', ...parts)).href)
}

const cuaLib = await importFromAsar('dsh-cua', 'lib', 'index.js')
const cuaGuidance = await importFromAsar('dsh-cua', 'lib', 'guidance.js')
const toolsLib = await importFromAsar('dsh-tools', 'lib', 'index.js')
const installCua = cuaLib.installCua
const CuaConfig = cuaLib.CuaConfig
const defineTool = toolsLib.defineTool
const windowsGuidance = buildGuidance({
  COMMON_GUIDANCE: cuaGuidance.COMMON_GUIDANCE,
  PLATFORM_INPUT_NOTES: cuaGuidance.PLATFORM_INPUT_NOTES,
  inputGap: DEFAULT_INPUT_GAP,
})

let hostCuaLib = null
let hostCuaConfig = null
let hostImportError = null
try {
  hostCuaLib = await importFromAsar('dsh-cua-windows', 'lib', 'index.js')
  hostCuaConfig = hostCuaLib.Config({})
} catch (error) {
  hostImportError = String(error?.stack || error)
  console.error('[host-proto] host cua-windows import failed: ' + hostImportError)
}

const CAPABILITIES = {
  platform: 'windows',
  methods: ['getCapabilities', 'listApps', 'findApps', 'getApp', 'launchApp', 'activate', 'show', 'listWindows', 'getState',
    'listActions', 'getActionSchema', 'performAction', 'invoke', 'mouseMove', 'toggleMouse', 'click', 'setValue', 'selectText',
    'typeText', 'paste', 'pressKey', 'sendKeyEvent', 'scroll', 'drag', 'screenshot'],
  appLevelAccessibility: false,
  systemInput: true,
  keyboard: ['window'],
  browser: false,
  coordinateSpace: 'screenshot-pixels',
}

let logSink = null
function writeLog(level, message) {
  const line = `${new Date().toISOString()} [${level}] ${message}`
  try { fs.appendFileSync(logSink, line + '\n') } catch {}
  try { console.log(line) } catch {}
}

function makeHello(config) {
  return {
    maxRequestBytes: config.maxRequestBytes,
    maxResponseBytes: config.maxResponseBytes,
    axTimeoutMs: config.axTimeoutMs,
    textEventIntervalMs: config.textEventIntervalMs,
    screenshotTimeoutMs: config.screenshotTimeoutMs,
    timeoutMs: config.timeoutMs,
    graceMs: config.graceMs,
    pollIntervalMs: 25,
    maxClickHoldMs: config.maxClickHoldMs,
    maxDiffNotifications: 50,
    recentActivityWindowMs: 'off',
    inputGap: DEFAULT_INPUT_GAP,
  }
}

export async function apply(ctx, rawConfig = {}) {
  const options = resolveOptions(rawConfig ?? {})
  fs.mkdirSync(options.stateDir, { recursive: true })
  logSink = options.logFile
  const log = (message) => writeLog('info', message)
  writeLog('info', `cua-vm provider apply (vm=${options.vm.name})`)

  const shared = getShared()
  const display = new VmDisplay({
    vm: options.vm,
    ssh: options.ssh,
    display: options.display,
    stateDir: options.stateDir,
    log: (message) => writeLog('info', message),
    warn: (message) => writeLog('warn', message),
    canShow: async () => (await lifecycle.getState()).state === 'Running',
  })
  const lifecycle = new VmLifecycle({
    vm: options.vm,
    ssh: options.ssh,
    guest: options.guest,
    log,
    idleShutdownMinutes: options.lifecycle.idleShutdownMinutes,
    shutdownOnDisable: options.lifecycle.shutdownOnDisable,
    onReady: async () => {
      // Finish display/basic-session provisioning before the CUA channel opens;
      // VMConnect opening against an already-started helper can disrupt it.
      try { await display.ensureVisible({ autoReboot: true }) } catch (error) { log('display ensure failed: ' + (error?.message ?? error)) }
      // VMConnect resizes itself after a guest resolution change; re-apply the
      // target window rect before the CUA channel opens.
      let resolutionChanged = false
      try {
        const result = await shared.ensureGuestResolution?.()
        resolutionChanged = result?.changed === true
      } catch (error) { log('guest resolution ensure failed: ' + (error?.message ?? error)) }
      if (resolutionChanged) {
        try { await display.ensureVisible({ reposition: true }) } catch (error) { log('display relayout failed: ' + (error?.message ?? error)) }
      }
      // Shared-folder sync stays off the CUA critical path.
      void (async () => {
        try { await shared.autoSyncShared?.() } catch (error) { log('shared folder auto sync failed: ' + (error?.message ?? error)) }
      })()
    },
    onStopping: () => display.hide(),
  })
  display.restartGuest = (options) => lifecycle.restartGuest(options)

  const { vm: _vm, ssh: _ssh, guest: _guest, lifecycle: _lifecycle, display: _display, network: _network, guestSettings: _guestSettings, stateDir: _stateDir, logFile: _logFile, ...cuaRaw } = rawConfig ?? {}
  const config = CuaConfig({
    ...cuaRaw,
    helperPath: cuaRaw.helperPath ?? 'cua-vm://guest-helper',
    timeoutMs: cuaRaw.timeoutMs ?? 60000,
    connectTimeoutMs: cuaRaw.connectTimeoutMs ?? 600000,
    screenshotTimeoutMs: cuaRaw.screenshotTimeoutMs ?? 60000,
    axTimeoutMs: cuaRaw.axTimeoutMs ?? 60000,
    graceMs: cuaRaw.graceMs ?? 60000,
  })

  shared.options = options
  shared.lifecycle = lifecycle
  shared.display = display
  shared.providerActive = false
  shared.installed = false
  shared.lastError = null
  shared.installedAt = null
  shared.checkGate = null

  let cuaScope = null
  let installed = false
  let checking = null
  let pollTimer = null
  let lastLoggedFailure = ''

  const clearPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null } }

  ctx.effect(() => () => {
    clearPoll()
    shared.providerActive = false
    shared.installed = false
    shared.checkGate = null
    shared.display = null
    void display.hide()
  }, 'cua-vm: provider state')

  const backend = {
    helperPath: config.helperPath,
    capabilities: CAPABILITIES,
    getGuidance: (_kind, systemInput) => windowsGuidance(systemInput, false),
    permissionParameters: (_method, permission) => ({ permission }),
    heldInputState: true,
    createChannel: (_owner, _nativeConfig) => new SshChannel({
      ssh: options.ssh,
      guest: options.guest,
      lifecycle,
      helloConfig: makeHello(config),
      log,
      gracefulKillMs: 6000,
      onActivity: () => {
        if (shared.installed && display.visible) {
          void display.ensureVisible({ throttleMs: 2500, assumeRunning: true })
        }
      },
    }),
    disposeNative: async () => {
      shared.installed = false
      writeLog('info', 'cua-vm provider disposing')
      try { await display.hide() } catch (error) { writeLog('warn', 'cua-vm display dispose: ' + error.message) }
      try { await lifecycle.dispose() } catch (error) { writeLog('warn', 'cua-vm dispose: ' + error.message) }
    },
  }

  let vmFiber = null
  let hostFiber = null
  let protoMode = 'vm'
  let protoError = null
  let switching = null

  const checkGate = async () => {
    if (!cuaScope) return false
    if (installed) return true
    if (checking) return checking
    checking = (async () => {
      let state
      try { state = await lifecycle.getState() } catch (error) { state = { state: 'Error', error: error.message } }
      shared.lastState = { ...state, at: Date.now() }
      shared.checkedAt = Date.now()
      if (state.state === 'NotFound' || state.state === 'Error') {
        shared.installed = false
        shared.lastError = state.state === 'Error' ? String(state.error ?? 'Hyper-V 不可访问') : null
        const signature = state.state + ':' + String(state.error ?? '')
        if (signature !== lastLoggedFailure) {
          lastLoggedFailure = signature
          writeLog('warn', state.state === 'NotFound'
            ? `silent gate: VM "${options.vm.name}" 未配置；不挂载 CUA tools，不回退 host CUA。`
            : `silent gate: ${shared.lastError.slice(0, 500)}`)
        }
        return false
      }
      lastLoggedFailure = ''
      try {
        if (!cuaScope) return false
        if (!vmFiber) {
          const ready = Promise.withResolvers()
          const fiber = cuaScope.plugin((scope) => {
            try { installCua(scope, config, backend); ready.resolve() } catch (error) { ready.reject(error) }
          })
          try { await ready.promise; vmFiber = fiber } catch (error) { try { await fiber.dispose() } catch {} ; throw error }
        }
        installed = true
        shared.installed = true
        shared.installedAt = Date.now()
        shared.lastError = null
        writeLog('info', `cua-vm provider installed (gate passed; VM state=${state.state})`)
        clearPoll()
        // If the VM is already running, show the optional VMConnect window
        // without waiting for the first CUA call. When the VM is Off, the
        // first CUA call starts it and lifecycle.ensureReady() shows it.
        if (state.state === 'Running') void display.ensureVisible()
        return true
      } catch (error) {
        shared.lastError = String(error?.message ?? error)
        shared.installed = false
        writeLog('warn', 'cua-vm installCua failed: ' + shared.lastError)
        return false
      }
    })().finally(() => { checking = null; shared.checking = false })
    shared.checking = true
    return checking
  }

  const protoSwitchTo = async (target) => {
    if (switching) return switching
    switching = (async () => {
      if (!['host', 'vm'].includes(target)) throw new Error('target must be host|vm')
      if (target === protoMode) return shared.proto.state()
      if (!cuaScope) throw new Error('cua scope unavailable')
      protoError = null
      writeLog('warn', '[host-proto] switching CUA target to ' + target)
      if (target === 'host') {
        if (!hostCuaLib) throw new Error('host cua-windows unavailable: ' + (hostImportError ?? 'unknown'))
        if (hostFiber) return shared.proto.state()
        if (vmFiber) { await vmFiber.dispose(); vmFiber = null }
        installed = false
        shared.installed = false
        const ready = Promise.withResolvers()
        const fiber = cuaScope.plugin(async (scope) => {
          try { await hostCuaLib.apply(scope, hostCuaConfig); ready.resolve() } catch (error) { ready.reject(error) }
        })
        try { await ready.promise } catch (error) {
          try { await fiber.dispose() } catch {}
          protoError = String(error?.stack || error)
          installed = false
          throw error
        }
        hostFiber = fiber
        installed = true
        shared.installed = true
        shared.installedAt = Date.now()
        shared.lastError = null
        protoMode = 'host'
        writeLog('info', '[host-proto] host cua-windows provider installed')
      } else {
        if (hostFiber) { try { await hostFiber.dispose() } catch (error) { writeLog('warn', '[host-proto] host dispose: ' + (error?.message ?? error)) } hostFiber = null }
        installed = false
        shared.installed = false
        const ok = await checkGate()
        if (!ok) throw new Error('VM provider reinstall failed: ' + (shared.lastError ?? 'unknown'))
        protoMode = 'vm'
        installed = true
        shared.installed = true
        writeLog('info', '[host-proto] VM provider reinstalled')
      }
      return shared.proto.state()
    })().finally(() => { switching = null })
    return switching
  }
  shared.proto = {
    state: () => ({ mode: protoMode, vm: Boolean(vmFiber), host: Boolean(hostFiber), hostAvailable: Boolean(hostCuaLib), error: protoError, switching: Boolean(switching) }),
    switchTo: protoSwitchTo,
  }

  // ---- Task-level host CUA targeting (formal, tool + user confirmation + lease) ----
  const HOST_LEASE_MS = 15 * 60 * 1000
  let cuaMode = normalizeCuaMode(shared.cuaMode ?? readSavedCuaMode(options.stateDir))
  shared.cuaMode = cuaMode
  let hostLease = null
  let hostClaim = null
  let hostQuestions = null
  ctx.inject(['userQuestions'], (scope) => {
    hostQuestions = scope.userQuestions
    scope.effect(() => () => { hostQuestions = null }, 'cua-vm: host-target questions')
  })

  const hostTargetPrompt = () => {
    if (cuaMode === 'vm') {
      return [
        '当前 CUA 模式为「仅使用 VM CUA」：所有 CUA 操作只能在隔离 VM 中进行，禁止切换到宿主 CUA；不要调用 cua_target(target:"host")。',
        'VM 仍可完成绝大多数任务：开启 VM 联网后可浏览网页/下载，使用共享文件夹可读写 host↔guest 同步目录，文档/文件处理与 guest 内应用操作照常。只有需要宿主独有能力时才会受限：例如操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置（Hyper-V/宿主系统/代理等），或直接操作仅存在于宿主桌面的窗口/未共享到 guest 的宿主路径。若任务确实必须使用宿主独有能力，请如实告知用户当前模式限制，并建议用户在 设置 → CUA 虚拟机 → CUA 模式 中改为「优先 VM CUA」或「手动切换」；不要尝试绕过。',
      ].join('\n')
    }
    if (cuaMode === 'manual') {
      const current = shared.proto?.state?.().mode === 'host' ? '宿主 CUA（cua-windows）' : '隔离 VM CUA（cua-vm）'
      return [
        '当前 CUA 模式为「手动切换」：CUA 指向的环境只由用户在设置页手动切换；插件不会根据任务、轮末或超时自动切换。不要调用 cua_target 切换目标。',
        '当前 CUA 指向：' + current + '。多数任务（网页、文档/文件处理等，配合 VM 联网/共享文件夹）可在 VM 完成；若任务需要宿主独有能力而当前是 VM，或当前宿主模式已不需要，请告知用户到 设置 → CUA 虚拟机 → CUA 模式 手动切换。',
      ].join('\n')
    }
    return [
      '你的 CUA 工具默认操作隔离 VM（guest），不是宿主机。',
      '只有当当前用户任务明确需要宿主独有能力（例如操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置如 Hyper-V/宿主系统/代理，或必须直接操作仅存在于宿主桌面的窗口/未共享到 guest 的宿主路径）时，才可调用 `cua_target` 工具（target: "host"，并填写 reason 说明任务为何需要宿主）；网页浏览/下载、文档与文件处理、guest 内应用操作等普通任务应继续使用 VM CUA（配合 VM 联网与共享文件夹），不要切宿主。',
      'target: "host" 会先向用户发起确认；用户同意后才热切到宿主 CUA；若用户拒绝或跳过，继续使用 VM CUA，不要绕过确认或重复纠缠。',
      '在宿主模式下，cua / cua_run_code 会操作宿主机桌面；完成有限的宿主操作后请立即调用 `cua_target`（target: "vm"）切回 VM，不要长时间占用宿主 CUA。',
      '宿主 CUA 是会话级临时租约：同一时间只能有一个会话持有；本轮结束时系统会自动切回 VM；如果收到宿主 CUA 正在被其他会话占用的错误，不要重试，继续 VM 内能完成的工作或如实告知用户。',
    ].join('\n')
  }
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'cua-vm:host-target',
    order: ctx.systemPrompt.getSectionOrder('TOOL_COMPUTER_USE') + 1,
    text: hostTargetPrompt,
    retirement: '宿主 CUA 切换指引不再适用。',
  }), 'cua-vm: host target prompt')

  const leaseBusyMessage = (owner) => `宿主 CUA 当前正由其他会话（${owner}）持有临时租约；同一时间只允许一个会话使用宿主 CUA。请勿并发切换或重试，先完成 VM 内可做的工作并告知用户。`
  const clearHostLease = () => {
    if (hostLease?.timer) clearTimeout(hostLease.timer)
    hostLease = null
  }
  const renewHostLease = () => {
    if (!hostLease) return
    if (hostLease.timer) clearTimeout(hostLease.timer)
    hostLease.expiresAt = Date.now() + HOST_LEASE_MS
    hostLease.timer = setTimeout(() => { void releaseHostLease('lease-timeout') }, HOST_LEASE_MS)
    hostLease.timer.unref?.()
  }
  async function releaseHostLease(reason) {
    const lease = hostLease
    if (!lease) return
    clearHostLease()
    writeLog('warn', `[cua-target] releasing host lease (${reason}) for session ${lease.sessionId}`)
    try {
      if (shared.proto?.state?.().mode === 'host') await shared.proto.switchTo('vm')
    } catch (error) {
      writeLog('warn', `[cua-target] auto return to VM failed: ${error?.message ?? error}`)
    }
  }

  async function switchTargetHost({ sessionId, reason, agent, callId, signal }) {
    if (cuaMode === 'vm') return { ok: false, target: 'host', denied: true, mode: shared.proto?.state?.().mode, message: '当前 CUA 模式为「仅使用 VM CUA」，不允许切换到宿主 CUA；所有 CUA 操作只在隔离 VM 中执行。' }
    if (cuaMode === 'manual') return { ok: false, target: 'host', denied: true, mode: shared.proto?.state?.().mode, message: '当前 CUA 模式为「手动切换」，插件不会自动切换 CUA 环境；请在 设置 → CUA 虚拟机 → CUA 模式 中手动切换。' }
    if (hostClaim && hostClaim !== sessionId) return { ok: false, target: 'host', denied: true, message: leaseBusyMessage(hostClaim) }
    if (!hostCuaLib) return { ok: false, target: 'host', message: '宿主 cua-windows 不可用：' + (hostImportError ?? '未知错误') }
    const st = shared.proto?.state?.()
    if (!st) return { ok: false, target: 'host', message: 'CUA 切换服务尚未就绪。' }
    if (st.mode === 'host') {
      if (hostLease?.sessionId === sessionId) {
        renewHostLease()
        return { ok: true, target: 'host', changed: false, mode: 'host', message: '当前已是宿主 CUA；本轮租约已续期。完成宿主操作后请调用 cua_target(target:"vm") 或结束本轮。' }
      }
      if (hostLease) return { ok: false, target: 'host', denied: true, mode: 'host', message: leaseBusyMessage(hostLease.sessionId) }
      return { ok: false, target: 'host', denied: true, mode: 'host', message: '宿主 CUA 当前已被设置页手动切换到宿主（非会话租约）。请先在设置页「切回 VM CUA」后再申请。' }
    }
    if (!st.vm || !shared.installed) return { ok: false, target: 'host', mode: st.mode, message: 'VM CUA 尚未就绪/挂载，不能申请宿主 CUA。' }
    if (!agent) return { ok: false, target: 'host', message: '无法确认当前会话（缺少 agent 上下文），拒绝切换到宿主。' }
    if (!hostQuestions) return { ok: false, target: 'host', message: '无法向用户请求确认（userQuestions 服务不可用），不能切换到宿主。' }
    let answer
    try {
      answer = await hostQuestions.ask({
        questions: [{
          id: 'cua-target-host',
          header: '临时切到宿主 CUA',
          question: '当前任务申请临时切换到宿主 CUA：\n' + reason + '\n\n切到宿主后 cua / cua_run_code 会操作宿主机桌面（不再是隔离 VM）；本轮结束或调用 cua_target(target:"vm") 后自动切回 VM。是否允许？',
          options: [{ label: '允许临时切换到宿主 CUA' }, { label: '保持 VM CUA（不切换）' }],
          multi_select: false,
        }],
        agent,
        signal,
        wait: { callId },
      })
    } catch (error) {
      return { ok: false, target: 'host', message: '请求用户确认失败：' + String(error?.message ?? error) }
    }
    const item = answer?.answers?.find((entry) => entry.id === 'cua-target-host') ?? answer?.answers?.[0]
    const selected = Array.isArray(item?.selected) ? item.selected : []
    const allowed = selected.some((label) => String(label).startsWith('允许临时切换到宿主 CUA'))
    if (!allowed) return { ok: false, target: 'host', denied: true, mode: st.mode, message: '用户未同意切换到宿主 CUA；请继续使用 VM CUA，不要重试。' }
    if (cuaMode !== 'auto') return { ok: false, target: 'host', denied: true, mode: shared.proto?.state?.().mode ?? st.mode, message: '在你确认期间 CUA 模式已改变，不再允许自动切换到宿主 CUA；请按当前模式设置处理。' }
    if (hostLease) return { ok: false, target: 'host', denied: true, mode: shared.proto?.state?.().mode ?? st.mode, message: leaseBusyMessage(hostLease.sessionId) }
    if (hostClaim && hostClaim !== sessionId) return { ok: false, target: 'host', denied: true, mode: st.mode, message: leaseBusyMessage(hostClaim) }
    if (shared.proto?.state?.().mode === 'host') return { ok: false, target: 'host', denied: true, mode: 'host', message: '宿主 CUA 在你确认期间已被其他入口切到宿主；请先切回 VM 后再申请。' }
    hostClaim = sessionId
    try {
      await shared.proto.switchTo('host')
    } catch (error) {
      if (hostClaim === sessionId) hostClaim = null
      return { ok: false, target: 'host', message: '切换到宿主 CUA 失败：' + String(error?.message ?? error) }
    }
    if (hostClaim === sessionId) hostClaim = null
    hostLease = { sessionId, startedAt: Date.now(), expiresAt: 0, timer: null }
    renewHostLease()
    writeLog('info', `[cua-target] host lease granted to session ${sessionId}: ${String(reason).slice(0, 300)}`)
    return { ok: true, target: 'host', changed: true, mode: 'host', message: '已切到宿主 CUA（临时租约，15 分钟内或本轮结束自动切回 VM）。完成宿主操作后请立即调用 cua_target(target:"vm") 切回。' }
  }

  async function switchTargetVm({ sessionId }) {
    const st = shared.proto?.state?.()
    if (!st) return { ok: false, target: 'vm', message: 'CUA 切换服务尚未就绪。' }
    if (st.mode !== 'host') {
      if (hostLease?.sessionId === sessionId) clearHostLease()
      return { ok: true, target: 'vm', changed: false, mode: st.mode, message: '当前已是 VM CUA。' }
    }
    if (cuaMode === 'manual') return { ok: false, target: 'vm', denied: true, mode: 'host', message: '当前 CUA 模式为「手动切换」，CUA 目标只能由设置页手动切换；请到 设置 → CUA 虚拟机 → CUA 模式 中手动切回 VM。' }
    if (hostLease && hostLease.sessionId !== sessionId) return { ok: false, target: 'vm', denied: true, mode: 'host', message: leaseBusyMessage(hostLease.sessionId) }
    clearHostLease()
    try {
      await shared.proto.switchTo('vm')
    } catch (error) {
      writeLog('warn', `[cua-target] switch back to VM failed: ${error?.message ?? error}`)
      return { ok: false, target: 'vm', message: '切回 VM CUA 失败：' + String(error?.message ?? error) }
    }
    writeLog('info', `[cua-target] host lease released by session ${sessionId}`)
    return { ok: true, target: 'vm', changed: true, mode: shared.proto.state().mode, message: '已切回 VM CUA；后续 cua / cua_run_code 将操作隔离 VM（VM 若已关机，首次调用会按需启动）。' }
  }

  async function setCuaMode(target) {
    const next = normalizeCuaMode(target)
    if (next === cuaMode) return shared.proto?.state?.() ?? null
    const prev = cuaMode
    writeSavedCuaMode(options.stateDir, next)
    cuaMode = next
    shared.cuaMode = next
    writeLog('info', `[cua-mode] ${prev} -> ${next}`)
    if (hostLease || hostClaim) {
      clearHostLease()
      hostClaim = null
      writeLog('warn', '[cua-mode] cleared host lease/claim on mode change')
    }
    if (shared.proto?.state?.().mode === 'host') {
      writeLog('warn', `[cua-mode] restoring VM target on mode change to ${next}`)
      await shared.proto.switchTo('vm')
    }
    return shared.proto?.state?.() ?? null
  }
  shared.setCuaMode = setCuaMode

  const targetTool = defineTool({
    name: 'cua_target',
    host: 'independent',
    description: '切换 CUA 操作目标。默认 CUA 在隔离 VM 中运行；仅当任务明确需要宿主独有能力（操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置如 Hyper-V/宿主系统/代理，或必须直接操作仅存在于宿主桌面的窗口/未共享到 guest 的宿主路径）时，调用 target:"host" 并填写 reason 申请临时切到宿主 CUA（会请求用户确认）；网页浏览/下载、文档与文件处理等普通任务应留在 VM（配合 VM 联网/共享文件夹）。宿主工作完成后调用 target:"vm" 切回 VM。每轮结束时系统会自动切回 VM。',
    parameters: {
      target: { type: 'string', enum: ['host', 'vm'], required: true, description: 'host=临时切到宿主 CUA；vm=切回隔离 VM CUA。' },
      reason: { type: 'string', description: 'target=host 时必填：当前任务为何必须访问宿主；会展示给用户确认。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          target: { type: 'string', enum: ['host', 'vm'], required: true },
          changed: { type: 'boolean' },
          denied: { type: 'boolean' },
          mode: { type: 'string' },
          message: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? JSON.stringify(value)) }],
    },
    async execute(args, exec) {
      const sessionId = exec?.agent?.id ?? exec?.agent?.session?.id ?? null
      const target = args.target === 'vm' ? 'vm' : 'host'
      if (!sessionId) return { ok: false, target, message: '无法确定当前会话身份（缺少 agent 上下文），拒绝切换 CUA 目标。' }
      if (target === 'host') {
        const reason = typeof args.reason === 'string' ? args.reason.trim() : ''
        if (!reason) return { ok: false, target: 'host', message: 'target="host" 时必须填写 reason，说明当前任务为何需要操作宿主 CUA。' }
        return switchTargetHost({ sessionId, reason, agent: exec.agent, callId: exec.callId, signal: exec.signal })
      }
      return switchTargetVm({ sessionId })
    },
  })
  ctx.effect(() => ctx.tools.register(targetTool), 'cua-vm: cua_target tool')

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    if (!hostLease || cuaMode !== 'auto' || event?.type !== 'turn/end') return
    const sid = session?.id ?? session?.header?.id
    if (!sid || sid !== hostLease.sessionId) return
    writeLog('info', `[cua-target] turn ended for host lease session ${sid}; auto-returning to VM`)
    void releaseHostLease('turn-end')
  }, { global: true }), 'cua-vm: host lease turn-end')
  ctx.effect(() => ctx.on('agent/disposed', (payload) => {
    const sid = payload?.agent?.id ?? payload?.agent?.session?.id
    if (!hostLease || cuaMode !== 'auto' || !sid || sid !== hostLease.sessionId) return
    writeLog('info', '[cua-target] lease owner session disposed; auto-returning to VM')
    void releaseHostLease('agent-disposed')
  }, { global: true }), 'cua-vm: host lease disposal')
  ctx.effect(() => () => { clearHostLease(); hostClaim = null; shared.setCuaMode = null }, 'cua-vm: host lease cleanup')

  const initial = Promise.withResolvers()

  ctx.inject(['computerUse', 'cuaEnabled', 'tools', 'systemPrompt', 'subprocess', 'agents'], (scope) => {
    cuaScope = scope
    shared.providerActive = true
    shared.installed = false
    shared.lastError = null
    shared.installedAt = null
    shared.checkGate = checkGate
    lastLoggedFailure = ''

    scope.effect(() => () => {
      if (cuaScope === scope) cuaScope = null
      shared.providerActive = false
      shared.installed = false
      shared.checkGate = null
      clearPoll()
      installed = false
      vmFiber = null
      hostFiber = null
      void display.hide()
    }, 'cua-vm: cua activation')

    void checkGate().finally(() => {
      initial.resolve()
      if (!installed && !pollTimer && cuaScope === scope) {
        pollTimer = setInterval(() => { if (!installed && cuaScope === scope) void checkGate() }, 15000)
        pollTimer.unref?.()
      }
    })
  })

  // If ui-cua is enabled, wait for the initial gate decision before apply()
  // resolves so the provider's tool registrations exist before Agents start.
  // If ui-cua is off, give late services a short grace period and continue.
  const hasCuaNow = Boolean(ctx.get('computerUse'))
  await Promise.race([
    initial.promise,
    new Promise((resolve) => { const timer = setTimeout(resolve, hasCuaNow ? 10000 : 1500); timer.unref?.() }),
  ])

  if (options.lifecycle.idleShutdownMinutes > 0) {
    log(`idle shutdown enabled: ${options.lifecycle.idleShutdownMinutes} min (only when no CUA channels are open)`)
  }
}
