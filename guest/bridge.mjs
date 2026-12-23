/**
 * SSH-invoked bridge from the host's NativeChannel to the guest agent's named pipe.
 *
 * argv[2] is either --ping or a base64url encoded JSON value: {"config": <helper hello config>}.
 * After connecting, the bridge sends one {"type":"open",...} line and then copies raw
 * bytes between its stdio and the agent. The agent owns the CUA helper and hello handshake.
 */
import net from 'node:net'

const PIPE = '\\\\.\\pipe\\dsh-cua-vm-agent'
const arg = process.argv[2] || ''
const timeout = setTimeout(() => { process.stderr.write('bridge timed out\n'); process.exit(2) }, 30000)
timeout.unref?.()

const sock = net.createConnection(PIPE)
sock.on('error', (error) => {
  clearTimeout(timeout)
  process.stderr.write('bridge connect failed: ' + error.message + '\n')
  process.exit(1)
})

if (arg === '--ping') {
  sock.on('connect', () => { sock.write('{"type":"ping"}\n') })
  let buf = ''
  sock.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    if (buf.includes('\n')) {
      clearTimeout(timeout)
      const ok = buf.includes('"pong"')
      process.stdout.write(buf)
      process.exit(ok ? 0 : 1)
    }
  })
  sock.on('close', () => { clearTimeout(timeout); process.exit(buf.includes('"pong"') ? 0 : 1) })
} else {
  let hello
  try {
    hello = JSON.parse(Buffer.from(arg, 'base64url').toString('utf8'))
    if (!hello || typeof hello !== 'object' || typeof hello.config !== 'object') throw new Error('bad hello payload')
  } catch (error) {
    clearTimeout(timeout)
    process.stderr.write('bridge bad hello argument: ' + error.message + '\n')
    process.exit(2)
  }
  sock.on('connect', () => {
    clearTimeout(timeout)
    sock.write(JSON.stringify({ type: 'open', hello }) + '\n')
    process.stdin.pipe(sock)
    sock.pipe(process.stdout)
  })
  process.stdin.on('error', () => {})
  process.stdout.on('error', () => {})
  sock.on('close', () => { clearTimeout(timeout); process.exit(0) })
  sock.on('end', () => { try { process.stdout.end() } catch {} })
  process.stdin.on('end', () => { try { sock.end() } catch {} })
}
