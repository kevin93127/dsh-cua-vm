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
const installCua = cuaLib.installCua
const CuaConfig = cuaLib.CuaConfig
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
