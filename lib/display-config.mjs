/**
 * Display/window settings shared by the provider, the settings API and the UI.
 *
 * `mode` is intentionally nullable until the user picks an explicit mode. The
 * settings page chooses the recommended mode when the switch is first turned on
 * (secondary-screen mode when the host has at least one non-primary display);
 * resolved API responses expose the effective mode.
 */
import fs from 'node:fs'
import path from 'node:path'

export const DISPLAY_MODES = ['bottom-right', 'bottom-left', 'secondary']
export const DISPLAY_SIZES = {
  small: { width: 480, height: 270, label: '小（480×270）' },
  medium: { width: 640, height: 360, label: '中（640×360）' },
  large: { width: 800, height: 450, label: '大（800×450）' },
}
export const DEFAULT_DISPLAY = {
  visible: false,
  mode: null,
  size: 'medium',
  secondaryScreen: null,
  margin: 16,
  alwaysOnTop: true,
}

export function displayFile(stateDir) {
  return path.join(stateDir, 'display.json')
}

const intOr = (value, fallback) => (Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback)

export function normalizeDisplay(raw = {}) {
  const mode = DISPLAY_MODES.includes(raw.mode) ? raw.mode : null
  const size = Object.hasOwn(DISPLAY_SIZES, raw.size) ? raw.size : DEFAULT_DISPLAY.size
  const secondaryScreen = typeof raw.secondaryScreen === 'string' && raw.secondaryScreen.trim()
    ? raw.secondaryScreen.trim()
    : null
  return {
    visible: raw.visible === true,
    mode,
    size,
    secondaryScreen,
    margin: Math.max(0, intOr(raw.margin, DEFAULT_DISPLAY.margin)),
    alwaysOnTop: raw.alwaysOnTop !== false,
  }
}

/** Read user settings saved by the settings page; null when absent/invalid. */
export function readSavedDisplay(stateDir) {
  try {
    const value = JSON.parse(fs.readFileSync(displayFile(stateDir), 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return normalizeDisplay(value)
  } catch {
    return null
  }
}

export function writeSavedDisplay(stateDir, raw) {
  const display = normalizeDisplay(raw)
  fs.mkdirSync(stateDir, { recursive: true })
  const file = displayFile(stateDir)
  const tmp = file + '.tmp-' + process.pid
  fs.writeFileSync(tmp, JSON.stringify(display, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
  return display
}
