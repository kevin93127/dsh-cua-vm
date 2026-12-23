/** NativeChannel backed by ssh.exe -> guest bridge -> guest agent -> dsh-cua-windows helper. */
import { spawn } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { sshBaseArgs, sshExecutable } from './lifecycle.mjs'

export class SshChannel {
  constructor({ ssh, guest, lifecycle, helloConfig, log, gracefulKillMs = 6000, onActivity }) {
    this.ssh = ssh
    this.guest = guest
    this.lifecycle = lifecycle
    this.helloConfig = helloConfig
    this.log = log ?? (() => {})
    this.onActivity = onActivity ?? (() => {})
    this.gracefulKillMs = gracefulKillMs
    this.stdout = new PassThrough()
    this.stdin = new PassThrough()
    this.stdout.on('error', () => {})
    this.stdin.on('error', () => {})
    this.closing = false
    this.finished = false
    this.child = null
    this.openedTracked = false
    this.activityBound = false
    this.killTimer = null
    this.done = new Promise((resolve, reject) => { this.resolveDone = resolve; this.rejectDone = reject })
    this.done.catch(() => {})
    this.closed = Promise.withResolvers()
    this.stdout.on('data', () => { this.lifecycle.channelActivity() })
    this.start()
  }

  async start() {
    try {
      await this.lifecycle.ensureReady()
      if (this.closing) { this.finish(0, null); return }
      const payload = JSON.stringify({ config: this.helloConfig })
      const b64 = Buffer.from(payload, 'utf8').toString('base64url')
      const remote = `"${this.guest.nodePath}" "${this.guest.bridgePath}" ${b64}`
      const args = sshBaseArgs(this.ssh, remote)
      const child = spawn(sshExecutable(this.ssh), args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      this.child = child
      if (!this.openedTracked) { this.openedTracked = true; this.lifecycle.channelOpened() }
      let stderr = ''
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 8000) stderr += chunk.toString('utf8')
        this.log('ssh stderr: ' + chunk.toString('utf8').trim().slice(0, 500))
      })
      child.stdin.on('error', (error) => { if (!this.closing) this.fail(error) })
      child.stdout.on('error', (error) => { this.fail(error) })
      child.on('error', (error) => { this.fail(error) })
      child.on('close', (code, signal) => {
        if (code !== 0 && code !== null && !this.closing) this.log(`ssh exited code=${code} signal=${signal} ${stderr.slice(0, 1000)}`)
        this.finish(code, signal)
      })
      this.stdin.pipe(child.stdin)
      // Attach only after pipe(): an earlier data listener would switch stdin
      // to flowing mode and drop requests written while ensureReady() runs.
      this.stdin.on('data', () => { try { this.onActivity() } catch {} })
      child.stdout.pipe(this.stdout)
      if (this.closing) this.sendClose()
    } catch (error) {
      this.fail(error)
    }
  }

  sendClose() {
    if (!this.child) return
    try { this.stdin.write('{"type":"close"}\n') } catch {}
    try { this.stdin.end() } catch {}
    if (!this.killTimer) {
      this.killTimer = setTimeout(() => { try { this.child?.kill() } catch {} }, this.gracefulKillMs)
      this.killTimer.unref?.()
    }
  }

  close() {
    if (this.closing) return
    this.closing = true
    if (this.child) this.sendClose()
    else this.finish(0, null)
  }

  waitForClose() { return this.closed.promise }

  fail(error) {
    if (this.finished) return
    this.log('channel failed: ' + (error?.message || String(error)))
    try { this.stdout.destroy(error instanceof Error ? error : new Error(String(error))) } catch {}
    try { this.rejectDone(error instanceof Error ? error : new Error(String(error))) } catch {}
    this.finish(null, null)
  }

  finish(code, signal) {
    if (this.finished) return
    this.finished = true
    if (this.killTimer) { clearTimeout(this.killTimer); this.killTimer = null }
    if (this.openedTracked) { this.openedTracked = false; this.lifecycle.channelClosed() }
    try { if (this.child) { this.child.stdin?.destroy?.(); this.child.stdout?.destroy?.(); this.child.stderr?.destroy?.() } } catch {}
    try { this.stdin.end() } catch {}
    try { this.stdout.end() } catch {}
    try { this.resolveDone() } catch {}
    this.closed.resolve()
  }
}
