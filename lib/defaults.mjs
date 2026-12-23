import os from 'node:os'
import path from 'node:path'
import { normalizeDisplay, readSavedDisplay } from './display-config.mjs'
import { normalizeNetwork, readSavedNetwork } from './network-config.mjs'
import { normalizeGuestConfig, readSavedGuestConfig } from './guest-config.mjs'

export function dshHome() {
  return process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh')
}

export function resolveOptions(raw = {}) {
  const stateDir = raw.stateDir ?? path.join(dshHome(), 'cua-vm')
  // Settings saved from the 「CUA 虚拟机」 page override the profile config.
  // With no saved file, profile `display.*` is the fallback.
  const savedDisplay = readSavedDisplay(stateDir)
  const display = normalizeDisplay({ ...(raw.display ?? {}), ...(savedDisplay ?? {}) })
  const savedNetwork = readSavedNetwork(stateDir)
  const network = normalizeNetwork({ ...(raw.network ?? {}), ...(savedNetwork ?? {}) })
  const savedGuest = readSavedGuestConfig(stateDir)
  const guestSettings = normalizeGuestConfig({ ...(raw.guestSettings ?? {}), ...(savedGuest ?? {}) })
  const lifecycleFallback = {
    idleShutdownMinutes: raw.lifecycle?.idleShutdownMinutes ?? 0,
    shutdownOnDisable: raw.lifecycle?.shutdownOnDisable ?? true,
    autoStart: raw.vm?.autoStart ?? true,
  }
  const autoStart = guestSettings.lifecycle?.autoStart ?? lifecycleFallback.autoStart
  return {
    stateDir,
    logFile: raw.logFile ?? path.join(stateDir, 'plugin.log'),
    vm: {
      name: raw.vm?.name ?? 'DSH-CUA-PoC',
      autoStart,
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
      idleShutdownMinutes: guestSettings.lifecycle?.idleShutdownMinutes ?? lifecycleFallback.idleShutdownMinutes,
      shutdownOnDisable: guestSettings.lifecycle?.shutdownOnDisable ?? lifecycleFallback.shutdownOnDisable,
    },
    // Optional host-visible VMConnect window. Off by default: the provider is
    // designed to stay invisible on the host desktop unless explicitly enabled.
    display,
    // VM internet access is opt-in; settings-page changes apply immediately.
    network,
    guestSettings: {
      timezone: guestSettings.timezone,
      disableUac: guestSettings.disableUac,
      sharedFolder: guestSettings.sharedFolder,
    },
  }
}
