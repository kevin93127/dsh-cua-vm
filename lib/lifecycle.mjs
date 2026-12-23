/** Hyper-V VM lifecycle for the CUA VM provider: lazy start, readiness wait, shutdown. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'

const execFileP = promisify(execFile)
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'

function quotePs(value) {
  return String(value).replaceAll("'", "''")
}

export function sshBaseArgs(ssh, remoteCommand) {
  return [
    '-i', ssh.keyFile,
    '-o', 'BatchMode=yes',
    '-o', 'IdentitiesOnly=yes',
    '-o', 'StrictHostKeyChecking=yes',
    '-o', `UserKnownHostsFile=${ssh.knownHostsFile}`,
    '-o', 'ConnectTimeout=8',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    '-o', 'LogLevel=ERROR',
    '-p', String(ssh.port ?? 22),
    `${ssh.user}@${ssh.host}`,
    remoteCommand,
  ]
}

export function sshExecutable(ssh) {
  if (ssh.sshPath && fs.existsSync(ssh.sshPath)) return ssh.sshPath
  return 'ssh'
}

export class VmLifecycle {
  constructor({ vm, ssh, guest, log, idleShutdownMinutes = 0, shutdownOnDisable = true, onReady, onStopping }) {
    this.vm = vm
    this.ssh = ssh
    this.guest = guest
    this.log = log ?? (() => {})
    this.idleShutdownMinutes = idleShutdownMinutes
    this.shutdownOnDisable = shutdownOnDisable
    this.onReady = onReady
    this.onStopping = onStopping
    this.openChannels = 0
    this.lastActivity = Date.now()
    this.idleTimer = null
    this.readyUntil = 0
    this.stopping = false
  }

  async runPs(script, timeoutMs = 30000) {
    return execFileP(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024,
    })
  }

  async getState() {
    const name = quotePs(this.vm.name)
    try {
      const { stdout } = await this.runPs(
        `$ErrorActionPreference='Stop'; $v=Get-VM | Where-Object { $_.Name -eq '${name}' } | Select-Object -First 1; if($null -eq $v){ [Console]::Out.Write('__NOT_FOUND__') } else { [Console]::Out.Write([string]$v.State) }`,
        20000,
      )
      const state = stdout.trim()
      if (state === '__NOT_FOUND__') return { state: 'NotFound' }
      return { state }
    } catch (error) {
      const stderr = (error.stderr || '').toString().trim()
      return { state: 'Error', error: stderr || error.message }
    }
  }

  pingCommand() {
    return `"${this.guest.nodePath}" "${this.guest.bridgePath}" --ping`
  }

  async ping(timeoutMs = 8000) {
    try {
      const { stdout } = await execFileP(sshExecutable(this.ssh), sshBaseArgs(this.ssh, this.pingCommand()), {
        timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024,
      })
      return stdout.includes('"pong"')
    } catch {
      return false
    }
  }

  async waitForAgent(timeoutMs) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (await this.ping(8000)) return true
      await new Promise((r) => setTimeout(r, 1500))
    }
    return false
  }

  async ensureReady() {
    if (this.readyUntil > Date.now() && this.openChannels > 0) return
    const state = await this.getState()
    this.log('vm state: ' + state.state + (state.error ? ' (' + state.error.slice(0, 300) + ')' : ''))
    if (state.state === 'NotFound') {
      throw new Error(`CUA VM "${this.vm.name}" 不存在。请先在插件页点击「一键配置 CUA 虚拟机」。`)
    }
    if (state.state === 'Error') {
      throw new Error(`无法访问 Hyper-V 或 VM "${this.vm.name}"：${state.error || '未知错误'}`)
    }
    if (state.state !== 'Running') {
      if (this.vm.autoStart === false) {
        throw new Error(`CUA VM "${this.vm.name}" 未运行（State=${state.state}），且 autoStart 已关闭。`)
      }
      this.log(`starting VM ${this.vm.name} (was ${state.state})`)
      try { await this.runPs(`$ErrorActionPreference='Stop'; Start-VM -Name '${quotePs(this.vm.name)}'`, 30000) } catch (error) {
        throw new Error(`无法启动 CUA VM "${this.vm.name}"：${(error.stderr || error.message).toString().trim().slice(0, 500)}`)
      }
      const deadline = Date.now() + (this.vm.bootTimeoutMs ?? 120000)
      let running = false
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1500))
        const cur = await this.getState()
        if (cur.state === 'Running') { running = true; break }
      }
      if (!running) throw new Error(`CUA VM "${this.vm.name}" 未能在 ${Math.round((this.vm.bootTimeoutMs ?? 120000) / 1000)} 秒内启动。`)
      this.log('VM running; waiting for guest agent and interactive desktop...')
    }
    const ok = await this.waitForAgent(this.vm.agentTimeoutMs ?? 90000)
    if (!ok) throw new Error(`CUA VM "${this.vm.name}" 已启动，但 guest agent/SSH 未就绪（可能需要自动登录或解锁 guest）。`)
    this.readyUntil = Date.now() + 5000
    this.log('VM + guest agent ready')
    if (this.onReady) {
      try { await this.onReady() } catch (error) { this.log('display onReady failed: ' + (error?.message ?? error)) }
    }
  }

  async #guestBootTimeMs() {
    const cmd = 'powershell.exe -NoProfile -Command "[Console]::Out.Write([string]([DateTimeOffset](Get-CimInstance Win32_OperatingSystem).LastBootUpTime).ToUnixTimeMilliseconds())"'
    try {
      const { stdout } = await execFileP(sshExecutable(this.ssh), sshBaseArgs(this.ssh, cmd), { timeout: 15000, windowsHide: true, maxBuffer: 64 * 1024 })
      const ms = Number(stdout.trim())
      return Number.isFinite(ms) ? ms : NaN
    } catch {
      return NaN
    }
  }

  async restartGuest({ timeoutMs = 120000 } = {}) {
    const name = quotePs(this.vm.name)
    const requestedAt = Date.now()
    this.log(`restarting guest ${this.vm.name} to apply basic-session setting`)
    try {
      await this.runPs(`$ErrorActionPreference='Stop'; Restart-VM -Name '${name}' -Force`, 30000)
    } catch (error) {
      throw new Error(`无法重启 guest "${this.vm.name}"：${String(error.stderr || error.message || error).trim().slice(0, 500)}`)
    }
    this.readyUntil = 0
    const deadline = Date.now() + (this.vm.bootTimeoutMs ?? timeoutMs)
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1500))
      const cur = await this.getState()
      if (cur.state === 'Running' && await this.ping(5000)) {
        const boot = await this.#guestBootTimeMs()
        if (Number.isFinite(boot) && boot > requestedAt - 5000) {
          this.log('VM + guest agent ready after guest restart')
          this.readyUntil = Date.now() + 5000
          return
        }
      }
    }
    throw new Error(`guest "${this.vm.name}" 重启后未在 ${Math.round((this.vm.bootTimeoutMs ?? timeoutMs) / 1000)} 秒内恢复就绪。`)
  }

  async stop({ force = false, timeoutMs = 60000 } = {}) {
    if (this.stopping) return
    this.stopping = true
    try {
      if (this.onStopping) {
        try { await this.onStopping() } catch (error) { this.log('display onStopping failed: ' + (error?.message ?? error)) }
      }
      const state = await this.getState()
      if (state.state !== 'Running') return
      this.log('stopping VM (guest shutdown)')
      try {
        const { promisify: promisifyCb } = await import('node:util')
        await promisifyCb(execFile)(sshExecutable(this.ssh), sshBaseArgs(this.ssh, 'shutdown.exe /s /t 0'), { timeout: 10000, windowsHide: true })
      } catch {}
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2000))
        const cur = await this.getState()
        if (cur.state !== 'Running' && cur.state !== 'Stopping') return
      }
      if (force) {
        this.log('guest shutdown timed out; forcing Stop-VM')
        await this.runPs(`$ErrorActionPreference='SilentlyContinue'; Stop-VM -Name '${quotePs(this.vm.name)}' -TurnOff -Force`, 30000).catch(() => {})
      }
    } finally { this.stopping = false }
  }

  channelOpened() {
    this.openChannels += 1
    this.lastActivity = Date.now()
    this.readyUntil = Date.now() + 5000
    if (this.idleShutdownMinutes > 0 && !this.idleTimer) {
      this.idleTimer = setInterval(() => { void this.checkIdle() }, 60000)
      this.idleTimer.unref?.()
    }
  }

  channelActivity() {
    this.lastActivity = Date.now()
  }

  channelClosed() {
    this.openChannels = Math.max(0, this.openChannels - 1)
    this.lastActivity = Date.now()
  }

  applySettings({ idleShutdownMinutes, shutdownOnDisable, autoStart } = {}) {
    if (idleShutdownMinutes !== undefined) {
      this.idleShutdownMinutes = Math.max(0, Number(idleShutdownMinutes) || 0)
      this.lastActivity = Date.now()
      if (this.idleShutdownMinutes > 0 && !this.idleTimer) {
        this.idleTimer = setInterval(() => { void this.checkIdle() }, 60000)
        this.idleTimer.unref?.()
      } else if (this.idleShutdownMinutes <= 0 && this.idleTimer) {
        clearInterval(this.idleTimer)
        this.idleTimer = null
      }
    }
    if (shutdownOnDisable !== undefined) this.shutdownOnDisable = shutdownOnDisable !== false
    if (autoStart !== undefined) this.vm.autoStart = autoStart !== false
  }

  async checkIdle() {
    if (this.idleShutdownMinutes <= 0 || this.openChannels > 0) return
    if (Date.now() - this.lastActivity < this.idleShutdownMinutes * 60000) return
    this.log('idle timeout; shutting down VM')
    try { await this.stop({ timeoutMs: 30000 }) } catch (error) { this.log('idle stop failed: ' + error.message) }
  }

  async dispose() {
    if (this.idleTimer) { clearInterval(this.idleTimer); this.idleTimer = null }
    if (this.onStopping) {
      try { await this.onStopping() } catch (error) { this.log('display onStopping failed: ' + (error?.message ?? error)) }
    }
    if (this.shutdownOnDisable) {
      try { await this.stop({ timeoutMs: 30000 }) } catch (error) { this.log('dispose stop failed: ' + error.message) }
    }
  }
}
