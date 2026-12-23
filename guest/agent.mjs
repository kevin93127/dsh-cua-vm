/**
 * DSH CUA VM guest agent.
 *
 * Runs inside the VM's interactive desktop session (started at logon).
 * dsh-cua-windows.exe is single-instance per interactive user session, so all
 * host bridges share one helper. Clients are reference-counted: only the last
 * client leaving sends close; an intermediate client only closes its own
 * helper socket.
 */
import { spawn } from 'node:child_process'
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const HELPER = path.join(ROOT, 'cua-windows', 'dsh-cua-windows.exe')
const PIPE = '\\\\.\\pipe\\dsh-cua-vm-agent'
const LOG = path.join(ROOT, 'agent.log')
const closedFrame = Buffer.from('{"type":"closed"}\n')

function log(...parts) {
  const line = `${new Date().toISOString()} ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}`
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 4 * 1024 * 1024) fs.renameSync(LOG, `${LOG}.old`)
  } catch {}
  try { fs.appendFileSync(LOG, line + '\n') } catch {}
  console.log(line)
}

const sha256File = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

let helper = null
let helperStarting = null
let helperUsers = 0
let stopping = false

function withTimeout(promise, ms, label) {
  const timer = setTimeout(() => { try { promise.catch(() => {}) } catch {} }, ms)
  timer.unref?.()
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms)
      t.unref?.()
    }),
  ])
}

async function readLineFrom(iterator, timeoutMs, label) {
  let buf = Buffer.alloc(0)
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new Error(`${label}: timed out waiting for line`)
    const next = await withTimeout(iterator.next(), remaining, label)
    if (next.done) throw new Error(`${label}: EOF while waiting for line`)
    buf = Buffer.concat([buf, Buffer.from(next.value)])
    const idx = buf.indexOf(10)
    if (idx >= 0) {
      return {
        line: buf.subarray(0, idx).toString('utf8').replace(/\r$/, ''),
        rest: buf.subarray(idx + 1),
      }
    }
  }
}

async function ensureHelper() {
  if (helper && helper.child.exitCode === null) return helper
  if (helperStarting) return helperStarting
  helperStarting = (async () => {
    if (!fs.existsSync(HELPER)) throw new Error(`CUA helper not found: ${HELPER}`)
    const runtimeKey = sha256File(HELPER)
    const args = ['--serve', '--instance-id', crypto.randomBytes(16).toString('hex'),
      '--runtime-key', runtimeKey, '--connect-timeout-ms', '30000', '--grace-ms', '10000',
      '--host-pid', String(process.pid)]
    log('starting helper', runtimeKey.slice(0, 12))
    const child = spawn(HELPER, args, { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let stderr = ''
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-4000) })
    child.on('error', (error) => log('helper spawn error', error.message))
    child.on('exit', (code, signal) => {
      log('helper exit', String(code), String(signal))
      if (helper && helper.child === child) helper = null
    })
    const iterator = child.stdout[Symbol.asyncIterator]()
    let startedFrame
    try {
      const first = await readLineFrom(iterator, 45000, 'helper startup')
      startedFrame = JSON.parse(first.line)
      if (startedFrame.type !== 'ready' || !startedFrame.endpoint) throw new Error('unexpected helper startup frame')
    } catch (error) {
      try { child.kill() } catch {}
      throw new Error(`helper failed to start: ${error.message}; ${stderr.slice(-800)}`)
    }
    const state = { child, iterator, endpoint: startedFrame.endpoint, runtimeKey, started: startedFrame }
    helper = state
    log('helper ready pid=' + startedFrame.pid)
    return state
  })().finally(() => { helperStarting = null })
  return helperStarting
}

async function connectEndpoint(endpoint) {
  const sock = net.createConnection(endpoint)
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('helper pipe connect timed out')) }, 10000)
    const onError = (error) => { clearTimeout(timer); sock.destroy(); reject(error) }
    sock.once('error', onError)
    sock.once('connect', () => { clearTimeout(timer); sock.off('error', onError); resolve() })
  })
  return sock
}

async function handleHelper(helperSock, iterator, firstRest, client, sessionId) {
  let sawClosed = false
  let helperEnded = false
  const outClosed = Promise.withResolvers()

  const forward = (chunk) => {
    if (!chunk || chunk.length === 0 || sawClosed) return
    // We need line framing only to find the exact {"type":"closed"} frame.
    let rest = chunk
    if (pd.buf.length) {
      rest = Buffer.concat([pd.buf, chunk])
      pd.buf = Buffer.alloc(0)
    }
    let offset = 0
    for (;;) {
      const idx = rest.indexOf(10, offset)
      if (idx < 0) {
        pd.buf = rest.subarray(offset)
        break
      }
      const line = rest.subarray(offset, idx + 1)
      offset = idx + 1
      if (line.equals(closedFrame)) {
        sawClosed = true
        log(sessionId, 'helper closed')
        break
      }
      if (!client.destroyed) client.write(line)
    }
    if (sawClosed) {
      outClosed.resolve()
      if (offset < rest.length) pd.buf = Buffer.alloc(0)
    }
  }
  const pd = { buf: Buffer.alloc(0) }

  const pump = (async () => {
    try {
      if (firstRest && firstRest.length) forward(firstRest)
      while (!sawClosed) {
        const next = await iterator.next()
        if (next.done) break
        forward(Buffer.from(next.value))
      }
    } catch (error) {
      log(sessionId, 'helper read error', error.message)
    } finally {
      helperEnded = true
      outClosed.resolve()
      try { helperSock.destroy() } catch {}
      if (!sawClosed) log(sessionId, 'helper ended without closed acknowledgement')
      try { if (!client.destroyed) client.end() } catch {}
    }
  })()

  return { forward, sawClosed: () => sawClosed, helperEnded: () => helperEnded, outClosed: outClosed.promise, pump }
}

async function handleClient(socket, n) {
  const sessionId = `ch${n}`
  socket.on('error', (error) => log(sessionId, 'client socket error', error.message))
  let helperSock = null
  let state = null
  let closeTimer = null
  let closed = false
  let usingHelper = false

  const stopHelper = () => {
    if (closed) return
    closed = true
    clearTimeout(closeTimer)
    if (helperSock && !helperSock.destroyed) {
      try { helperSock.write('{"type":"close"}\n') } catch {}
      closeTimer = setTimeout(() => { try { if (!helperSock.destroyed) helperSock.destroy() } catch {} }, 4000)
      closeTimer.unref?.()
    }
  }

  const releaseClient = () => {
    if (!usingHelper) return false
    usingHelper = false
    helperUsers = Math.max(0, helperUsers - 1)
    return helperUsers === 0
  }

  try {
    const iterator = socket[Symbol.asyncIterator]()
    const first = await readLineFrom(iterator, 15000, sessionId + ' open')
    let open
    try { open = JSON.parse(first.line) } catch { open = null }
    if (!open || typeof open !== 'object') { socket.destroy(); return }
    if (open.type === 'ping') { socket.end('{"type":"pong"}\n'); return }
    if (open.type !== 'open') { log(sessionId, 'unexpected open type', open.type); socket.destroy(); return }

    const h = await ensureHelper()
    helperUsers += 1
    usingHelper = true
    helperSock = await connectEndpoint(h.endpoint)
    helperSock.on('error', (error) => log(sessionId, 'helper socket error', error.message))

    const hit = helperSock[Symbol.asyncIterator]()
    const hello = {
      type: 'hello', protocol: 1, runtimeKey: h.runtimeKey,
      config: (open.hello && open.hello.config) || {},
    }
    helperSock.write(JSON.stringify(hello) + '\n')
    const ready = await readLineFrom(hit, 30000, sessionId + ' hello')
    let readyFrame
    try { readyFrame = JSON.parse(ready.line) } catch { readyFrame = null }
    if (!readyFrame || readyFrame.type !== 'ready') throw new Error('helper rejected hello: ' + ready.line.slice(0, 300))

    state = await handleHelper(helperSock, hit, ready.rest, socket, sessionId)
    state.pump.catch(() => {})

    // Forward client -> helper, preserving every byte (request JSONL and cancel/dispatch control frames).
    if (first.rest && first.rest.length) helperSock.write(first.rest)
    try {
      for (;;) {
        const next = await iterator.next()
        if (next.done) break
        if (helperSock.destroyed) break
        helperSock.write(next.value)
      }
    } catch (error) {
      log(sessionId, 'client read error', error.message)
    }
    log(sessionId, 'client input ended')
    const last = releaseClient()
    if (last) stopHelper()
    await Promise.race([state.outClosed, new Promise((r) => setTimeout(r, last ? 4500 : 300))])
  } catch (error) {
    log(sessionId, 'channel error', error.message)
    try { if (helperSock && !helperSock.destroyed) helperSock.destroy() } catch {}
    try { if (!socket.destroyed) socket.destroy() } catch {}
  } finally {
    clearTimeout(closeTimer)
    try { if (helperSock && !helperSock.destroyed) helperSock.destroy() } catch {}
    if (usingHelper) {
      const lastClient = releaseClient()
      if (lastClient && !closed) { try { helperSock?.write('{"type":"close"}\n') } catch {} }
    }
    try { if (!socket.destroyed) socket.end() } catch {}
  }
}

let connectionCounter = 0
const server = net.createServer((socket) => {
  const id = ++connectionCounter
  handleClient(socket, id).catch((error) => log(`ch${id}`, 'unhandled', error.message))
})

server.on('error', (error) => {
  log('server error', error.message)
  process.exitCode = 1
})

server.listen(PIPE, () => {
  log('agent listening', PIPE, 'pid=' + process.pid)
})

function shutdown() {
  if (stopping) return
  stopping = true
  log('shutting down')
  try { server.close() } catch {}
  try { if (helper) helper.child.kill() } catch {}
  setTimeout(() => process.exit(0), 500)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
process.on('SIGHUP', shutdown)
process.on('uncaughtException', (error) => { log('uncaughtException', error.stack || error.message) })
process.on('unhandledRejection', (error) => { log('unhandledRejection', (error && error.stack) || String(error)) })
