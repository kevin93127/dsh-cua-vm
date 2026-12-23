import os from 'node:os'
import path from 'node:path'

export function dshHome() {
  return process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh')
}

export function resolveOptions(raw = {}) {
  const stateDir = raw.stateDir ?? path.join(dshHome(), 'cua-vm')
  return {
    stateDir,
    logFile: raw.logFile ?? path.join(stateDir, 'plugin.log'),
    vm: {
      name: raw.vm?.name ?? 'DSH-CUA-PoC',
      autoStart: raw.vm?.autoStart ?? true,
      bootTimeoutMs: raw.vm?.bootTimeoutMs ?? 120000,
      agentTimeoutMs: raw.vm?.agentTimeoutMs ?? 90000,
    },
    ssh: {
      host: raw.ssh?.host ?? '192.168.250.10',
      port: raw.ssh?.port ?? 22,
      user: raw.ssh?.user ?? 'cua',
      keyFile: raw.ssh?.keyFile ?? path.join(stateDir, 'ssh', 'id_ed25519'),
      knownHostsFile: raw.ssh?.knownHostsFile ?? path.join(stateDir, 'ssh', 'known_hosts'),
      sshPath: raw.ssh?.sshPath ?? 'C:\\Windows\\System32\\OpenSSH\\ssh.exe',
    },
    guest: {
      nodePath: raw.guest?.nodePath ?? 'C:\\cua-vm\\node.exe',
      bridgePath: raw.guest?.bridgePath ?? 'C:\\cua-vm\\bridge.mjs',
    },
    lifecycle: {
      idleShutdownMinutes: raw.lifecycle?.idleShutdownMinutes ?? 0,
      shutdownOnDisable: raw.lifecycle?.shutdownOnDisable ?? true,
    },
  }
}
