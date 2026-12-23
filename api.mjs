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
import { fileURLToPath } from 'node:url'
import { VmLifecycle } from './lib/lifecycle.mjs'
import { resolveOptions } from './lib/defaults.mjs'
import { getShared } from './lib/shared.mjs'
import { listMonitors } from './lib/display.mjs'
import { DISPLAY_MODES, DISPLAY_SIZES, displayFile, writeSavedDisplay } from './lib/display-config.mjs'

export const name = 'cua-vm-api'
export const inject = []

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const API_PATH = '/api/cua-vm'
const MAX_BODY = 256 * 1024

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

function setupPrompt(o) {
  const guide = path.join(PLUGIN_DIR, 'docs', 'SETUP.zh.md')
  const doctor = path.join(PLUGIN_DIR, 'scripts', 'cua-vm-doctor.ps1')
  return [
    '这是一次由 DSH「CUA 虚拟机」插件一键配置按钮启动的配置会话。请直接执行，不要只给用户操作手册。',
    '',
    '先做两件事：',
    `1. 读取配置指南：${guide}`,
    `2. 运行只读体检脚本：powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${doctor}" -VmName "${o.vm.name}" -SshHost "${o.ssh.host}" -SshUser "${o.ssh.user}" -KeyFile "${o.ssh.keyFile}" -KnownHostsFile "${o.ssh.knownHostsFile}"`,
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
    '重要：用户说「一键配置」不代表允许你静默扩权。缺少管理员权限、需要重启、缺少 Windows 10/11 ISO 授权、guest 锁屏等都需要如实说明并让用户决定。',
  ].join('\n')
}

async function startSetupSession(scope, runtime) {
  const o = runtime.shared.options ?? runtime.ownOptions
  const setupDir = path.join(o.stateDir, 'setup-workspace')
  fs.mkdirSync(setupDir, { recursive: true })
  const created = await scope.sessionController.create({ cwd: setupDir })
  const sessionId = created.sessionId
  let renamed = false
  try { await scope.sessionController.rename({ sessionId, title: '配置 CUA 虚拟机' }); renamed = true } catch (error) {
    runtime.log('setup session rename failed: ' + error.message)
  }
  const prompt = setupPrompt(o)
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
    recommendedMode,
    saved: fs.existsSync(displayFile(runtime.options.stateDir)),
    monitors,
    sizes: DISPLAY_SIZES,
    monitorsError: monitorsResult.ok ? null : (monitorsResult.error ?? null),
    window: shared.display?.last ?? null,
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
    display,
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
  return saved
}

function registerApi(scope, runtime) {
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
          if (body?.action === 'set-display') {
            runtime.log('display settings updated from settings page: ' + JSON.stringify(await saveDisplay(runtime, body.display)))
            return sendJson(res, 200, { ok: true, ...(await describeStatus(runtime)) })
          }
          return sendJson(res, 400, { error: '未知 action；支持 start-setup / recheck / set-display' })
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
