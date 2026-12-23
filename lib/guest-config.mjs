/**
 * Settings for guest behaviour beyond the network/display switches:
 * timezone, UAC, shared folder and lifecycle. Saved to guest.json by the
 * settings page; profile config remains the fallback.
 */
import fs from 'node:fs'
import path from 'node:path'

export const DEFAULT_GUEST_SETTINGS = {
  timezone: { mode: 'follow', id: '' },
  disableUac: false,
  sharedFolder: { enabled: false, autoSyncIn: false },
}

export const IDLE_SHUTDOWN_OPTIONS = [
  { value: 0, label: '不自动关机（默认）' },
  { value: 15, label: '15 分钟' },
  { value: 30, label: '30 分钟' },
  { value: 60, label: '1 小时' },
]

export function guestConfigFile(stateDir) {
  return path.join(stateDir, 'guest.json')
}

export function normalizeGuestConfig(raw = {}) {
  const rawTimezone = raw?.timezone && typeof raw.timezone === 'object' ? raw.timezone : {}
  const mode = rawTimezone.mode === 'custom' ? 'custom' : 'follow'
  const shared = raw?.sharedFolder && typeof raw.sharedFolder === 'object' ? raw.sharedFolder : {}
  return {
    timezone: { mode, id: typeof rawTimezone.id === 'string' ? rawTimezone.id.trim() : '' },
    disableUac: raw?.disableUac === true,
    sharedFolder: { enabled: shared.enabled === true, autoSyncIn: shared.autoSyncIn === true },
    lifecycle: normalizeGuestLifecycle(raw?.lifecycle),
  }
}

function normalizeGuestLifecycle(raw) {
  if (!raw || typeof raw !== 'object') return null
  const idle = Number(raw.idleShutdownMinutes)
  return {
    idleShutdownMinutes: Number.isFinite(idle) && idle >= 0 ? Math.trunc(idle) : 0,
    autoStart: raw.autoStart !== false,
    shutdownOnDisable: raw.shutdownOnDisable !== false,
  }
}

export function readSavedGuestConfig(stateDir) {
  try {
    const value = JSON.parse(fs.readFileSync(guestConfigFile(stateDir), 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return normalizeGuestConfig(value)
  } catch {
    return null
  }
}

export function writeSavedGuestConfig(stateDir, raw) {
  const guest = normalizeGuestConfig(raw)
  fs.mkdirSync(stateDir, { recursive: true })
  const file = guestConfigFile(stateDir)
  const tmp = file + '.tmp-' + process.pid
  fs.writeFileSync(tmp, JSON.stringify(guest, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
  return guest
}
