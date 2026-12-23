/**
 * Optional host-visible VMConnect window (plan A minimal implementation).
 *
 * Off by default. When `display.visible` is true, the provider opens a
 * VMConnect *basic session* window for the guest, places it using Win32
 * SetWindowPos and closes it when the VM/provider stops.
 *
 * Enhanced session must be disabled inside the guest
 * (DisableEnhancedSessionConsoleConnection=1) so VMConnect stays in the
 * console session that owns the guest agent/helper (and does not enable RDP
 * clipboard/drive redirection). A newly written setting needs a guest reboot.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sshBaseArgs, sshExecutable } from './lifecycle.mjs'
import { DISPLAY_SIZES } from './display-config.mjs'

const execFileP = promisify(execFile)
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const PLUGIN_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const WINDOW_SCRIPT = path.join(PLUGIN_DIR, 'scripts', 'cua-vm-window.ps1')
const BASIC_SESSION_MARKER = 'display-basic-session-pending.json'
const REG_ADD = 'reg add "HKLM\\Software\\Microsoft\\Virtual Machine\\Guest" /v DisableEnhancedSessionConsoleConnection /t REG_DWORD /d 1 /f'
const REG_STATE = `powershell.exe -NoProfile -Command "$ErrorActionPreference='SilentlyContinue'; $v=(Get-ItemProperty -Path 'HKLM:\\Software\\Microsoft\\Virtual Machine\\Guest' -Name DisableEnhancedSessionConsoleConnection).DisableEnhancedSessionConsoleConnection; if($null -eq $v){[Console]::Out.Write('MISSING')} else {[Console]::Out.Write('VALUE=' + [int]$v)}"`

async function runWindowScript(args, timeoutMs = 45000) {
  const { stdout, stderr } = await execFileP(POWERSHELL, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', WINDOW_SCRIPT, ...args,
  ], { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024, encoding: 'utf8' })
  const text = String(stdout ?? '').trim()
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const last = lines.pop() ?? ''
  try { return JSON.parse(last) } catch {
    throw new Error('window script returned non-JSON output: ' + (text || String(stderr ?? '')).slice(0, 400))
  }
}

/** Enumerate host displays (id / bounds / who is primary). Never throws. */
export async function listMonitors() {
  try {
    const result = await runWindowScript(['-Action', 'monitors'], 20000)
    if (!result?.ok) throw new Error(result?.error ?? 'monitor enumeration failed')
    return { ok: true, monitors: Array.isArray(result.monitors) ? result.monitors : [] }
  } catch (error) {
    return { ok: false, monitors: [], error: String(error?.message ?? error) }
  }
}

export class VmDisplay {
  constructor({ vm, ssh, display, stateDir, log, warn, canShow, restartGuest }) {
    this.vm = vm
    this.ssh = ssh
    this.display = display ?? {}
    this.stateDir = stateDir
    this.log = log ?? (() => {})
    this.warn = warn ?? this.log
    this.canShow = canShow
    this.restartGuest = restartGuest ?? null
    this.last = null
    this.lastError = null
    this.windowShown = false
    this.lastPreserveCheckAt = 0
    this.chain = Promise.resolve()
  }

  get visible() {
    return this.display?.visible === true
  }

  #enqueue(fn) {
    const run = this.chain.then(fn, fn)
    this.chain = run.catch(() => {})
    return run
  }

  async #runRemote(remoteCommand, timeoutMs = 15000) {
    try {
      const { stdout, stderr } = await execFileP(sshExecutable(this.ssh), sshBaseArgs(this.ssh, remoteCommand), {
        timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024,
      })
      return { ok: true, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }
    } catch (error) {
      return { ok: false, stdout: String(error.stdout ?? ''), stderr: String(error.stderr ?? error.message ?? ''), error }
    }
  }

  async #guestBootTimeMs() {
    // [Console]::Out.Write avoids PowerShell's CLIXML wrapper on redirected stdout.
    const cmd = 'powershell.exe -NoProfile -Command "[Console]::Out.Write([string]([DateTimeOffset](Get-CimInstance Win32_OperatingSystem).LastBootUpTime).ToUnixTimeMilliseconds())"'
    const result = await this.#runRemote(cmd, 15000)
    if (!result.ok) return NaN
    const ms = Number(result.stdout.trim())
    return Number.isFinite(ms) ? ms : NaN
  }

  /**
   * Ensure guests stay in the basic console session. Returns { ok, needReboot?, changed? }.
   * If the value was missing, we write it and wait for a guest reboot before
   * launching VMConnect (otherwise VMConnect may enter enhanced session).
   */
  async ensureBasicSession() {
    const markerPath = path.join(this.stateDir, BASIC_SESSION_MARKER)
    const query = await this.#runRemote(REG_STATE)
    const state = query.ok ? query.stdout.trim() : ''
    if (!query.ok || !(state === 'MISSING' || state.startsWith('VALUE='))) {
      const detail = String(query.stderr || query.stdout || query.error?.message || '未知错误').trim().slice(0, 300)
      return { ok: false, error: '查询 guest 基本会话设置失败：' + detail }
    }
    const enabled = state === 'VALUE=1'
    if (enabled) {
      if (fs.existsSync(markerPath)) {
        try {
          const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'))
          const changedAt = Number(marker?.changedAt)
          const boot = await this.#guestBootTimeMs()
          // The guest clock is expected to be synchronized with the host. Give
          // a small slack because LastBootUpTime has sub-second granularity.
          if (Number.isFinite(boot) && Number.isFinite(changedAt) && boot > changedAt - 5000) {
            try { fs.rmSync(markerPath, { force: true }) } catch {}
            return { ok: true }
          }
          return { ok: false, needReboot: true }
        } catch {
          // Unreadable marker: require one more confirmed boot, keep the marker.
          return { ok: false, needReboot: true }
        }
      }
      return { ok: true }
    }
    const add = await this.#runRemote(REG_ADD, 15000)
    const verify = await this.#runRemote(REG_STATE, 15000)
    const nowEnabled = verify.ok && verify.stdout.trim() === 'VALUE=1'
    if (!nowEnabled) {
      return { ok: false, error: '无法在 guest 写入 DisableEnhancedSessionConsoleConnection=1（需要 guest 管理员权限）: ' + String(add.stderr || add.stdout || '').trim().slice(0, 300) }
    }
    try {
      fs.mkdirSync(this.stateDir, { recursive: true })
      fs.writeFileSync(markerPath, JSON.stringify({ changedAt: Date.now(), vm: this.vm.name }) + '\n')
    } catch {}
    return { ok: false, needReboot: true, changed: true }
  }

  async #showNow({ reposition = false, autoReboot = false } = {}) {
    if (!reposition) {
      // Fast path: an existing window is left untouched (including a manual
      // position). Only a missing window needs the guest/basic-session checks
      // and a fresh VMConnect launch.
      try {
        const status = await runWindowScript(['-Action', 'status', '-VmName', this.vm.name], 15000)
        if (status?.found && status.window?.visible) {
          this.windowShown = true
          this.lastError = null
          this.last = {
            ok: true,
            action: 'show',
            created: false,
            preserved: true,
            window: status.window,
            at: Date.now(),
          }
          return this.last
        }
      } catch {}
    }
    let basic = await this.ensureBasicSession()
    if (!basic.ok && basic.needReboot && autoReboot && this.restartGuest) {
      this.log('display: guest reboot required for basic session; restarting guest automatically')
      this.last = { ok: false, restarting: true, needReboot: true, error: '正在重启 guest 以启用基本会话…', at: Date.now() }
      try {
        await this.restartGuest()
      } catch (error) {
        const message = '自动重启 guest 失败：' + String(error?.message ?? error)
        this.last = { ok: false, needReboot: true, error: message, at: Date.now() }
        this.lastError = message
        this.warn('display: ' + message)
        return this.last
      }
      basic = await this.ensureBasicSession()
    }
    if (!basic.ok) {
      const needReboot = basic.needReboot === true
      if (needReboot) {
        const message = basic.changed
          ? '已写入 guest 基本会话设置（DisableEnhancedSessionConsoleConnection=1）；请重启 guest 后再打开 VM 窗口。'
          : 'guest 基本会话设置尚未生效；请先重启 guest，再打开 VM 窗口。'
        this.last = { ok: false, needReboot, changed: basic.changed === true, error: message, at: Date.now() }
        this.warn('display: ' + message)
      } else {
        this.last = { ok: false, needReboot, changed: basic.changed === true, error: basic.error ?? null, at: Date.now() }
        this.lastError = basic.error ?? 'basic session setup failed'
        this.warn('display: ' + this.lastError)
      }
      return this.last
    }

    const size = DISPLAY_SIZES[this.display.size] ?? DISPLAY_SIZES.medium
    let mode = this.display.mode ?? null
    let secondaryScreen = this.display.secondaryScreen ?? null
    if (!mode || mode === 'secondary') {
      const monitorInfo = await listMonitors()
      const secondaries = monitorInfo.monitors.filter((monitor) => !monitor.primary)
      if (mode === 'secondary' && secondaries.length === 0) {
        this.warn('display: 未检测到副屏，回退到右下角模式')
        mode = 'bottom-right'
      } else if (!mode) {
        mode = secondaries.length > 0 ? 'secondary' : 'bottom-right'
      }
      if (mode === 'secondary' && (!secondaryScreen || !secondaries.some((monitor) => monitor.id === secondaryScreen))) {
        secondaryScreen = secondaries[0]?.id ?? null
      }
    }
    const args = ['-Action', 'show', '-VmName', this.vm.name, '-Margin', String(this.display.margin ?? 16)]
    if (mode === 'secondary') {
      args.push('-Fill', '-Screen', secondaryScreen || 'auto-secondary')
    } else {
      args.push(
        '-Anchor', mode === 'bottom-left' ? 'bottom-left' : 'bottom-right',
        '-Screen', 'primary',
        '-Width', String(size.width),
        '-Height', String(size.height),
      )
    }
    if (this.display.alwaysOnTop !== false) args.push('-AlwaysOnTop')
    if (!reposition) args.push('-PreserveExisting')

    const result = await runWindowScript(args)
    if (!result?.ok) throw new Error(result?.error ?? 'window script failed')
    this.windowShown = true
    this.lastError = null
    this.last = { ...result, at: Date.now() }
    if (!result.preserved) {
      const rect = result.window?.rect
      this.log(`display: VM window ${result.created ? 'opened' : 'repositioned'} (pid=${result.window?.pid}, hwnd=${result.window?.hwnd}, rect=${rect ? `${rect.x},${rect.y} ${rect.width}x${rect.height}` : '?'})`)
    }
    return this.last
  }

  /**
   * Open the VM window if missing; otherwise keep an existing window where it
   * is. Pass reposition:true only for explicit display-setting changes.
   * Never throws.
   */
  async ensureVisible({ reposition = false, throttleMs = 0, assumeRunning = false, autoReboot = false } = {}) {
    if (!this.visible) return { ok: true, skipped: true }
    if (!reposition && throttleMs > 0) {
      const now = Date.now()
      if (now - (this.lastPreserveCheckAt || 0) < throttleMs) return { ok: true, skipped: true, reason: 'throttled' }
      this.lastPreserveCheckAt = now
    }
    if (!assumeRunning && this.canShow) {
      try {
        if (!(await this.canShow())) return { ok: true, skipped: true, reason: 'vm-not-running' }
      } catch {
        return { ok: true, skipped: true, reason: 'vm-state-unavailable' }
      }
    }
    return this.#enqueue(async () => {
      try { return await this.#showNow({ reposition, autoReboot }) } catch (error) {
        this.lastError = String(error?.message ?? error)
        this.last = { ok: false, error: this.lastError, at: Date.now() }
        this.warn('display: ' + this.lastError)
        return this.last
      }
    })
  }

  /** Close VMConnect windows owned by this VM when display mode is on. Never throws. */
  async hide() {
    if (!this.visible && !this.windowShown) return { ok: true, skipped: true }
    return this.#enqueue(async () => {
      try {
        const result = await runWindowScript(['-Action', 'hide', '-VmName', this.vm.name])
        this.windowShown = false
        if (result?.closed) this.log(`display: closed ${result.closed} VM window(s)`)
        return result ?? { ok: true, closed: 0 }
      } catch (error) {
        this.lastError = String(error?.message ?? error)
        this.warn('display hide failed: ' + this.lastError)
        return { ok: false, error: this.lastError }
      }
    })
  }

  /** Apply a new display setting live (from the settings page). */
  async applySettings(display) {
    this.display = display ?? {}
    if (this.visible) return this.ensureVisible({ reposition: true, autoReboot: true })
    return this.hide()
  }
}
