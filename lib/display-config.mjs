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
export const GUEST_RESOLUTIONS = {
  auto: '自动（跟随窗口模式）',
  '1600x900': '1600×900',
  '1920x1080': '1920×1080',
  '2560x1600': '2560×1600',
}
// Hyper-V Video modes reported by EnumDisplaySettings in the guest.
export const GUEST_MODES = [
  [640, 480], [800, 600], [1024, 600], [1024, 768], [1152, 864], [1280, 768], [1280, 800], [1280, 1024],
  [1366, 768], [1440, 900], [1600, 768], [1600, 900], [1600, 1200], [1680, 1050], [1856, 1392],
  [1920, 1080], [1920, 1200], [2560, 1600],
]
export const DEFAULT_DISPLAY = {
  visible: false,
  mode: null,
  size: 'medium',
  secondaryScreen: null,
  margin: 16,
  alwaysOnTop: true,
  guestResolution: 'auto',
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
    guestResolution: Object.hasOwn(GUEST_RESOLUTIONS, raw.guestResolution) ? raw.guestResolution : DEFAULT_DISPLAY.guestResolution,
  }
}

function parseResolution(value) {
  const match = /^(\d+)x(\d+)$/.exec(String(value ?? ''))
  if (!match) return null
  return { width: Number(match[1]), height: Number(match[2]) }
}

function chooseGuestMode(screenWidth, screenHeight) {
  const targetAspect = screenWidth / screenHeight
  const fitting = GUEST_MODES
    .filter(([width, height]) => width <= screenWidth && height <= screenHeight)
    .map(([width, height]) => ({ width, height, aspect: width / height, area: width * height }))
    .sort((a, b) => (Math.abs(a.aspect - targetAspect) - Math.abs(b.aspect - targetAspect)) || (b.area - a.area))
  if (fitting[0]) return { width: fitting[0].width, height: fitting[0].height }
  const smallest = [...GUEST_MODES].sort((a, b) => a[0] * a[1] - b[0] * b[1])[0]
  return smallest ? { width: smallest[0], height: smallest[1] } : null
}

export function resolveGuestResolution(display = {}, monitors = []) {
  const manual = parseResolution(display.guestResolution)
  if (manual) return { ...manual, source: 'manual' }
  if (display.visible === true && display.mode === 'secondary') {
    const secondaries = monitors.filter((monitor) => !monitor.primary)
    const monitor = secondaries.find((item) => item.id === display.secondaryScreen) ?? secondaries[0]
    const bounds = monitor?.bounds ?? {}
    if (bounds.width > 0 && bounds.height > 0) {
      const scale = Number(monitor?.scale) > 0 ? Number(monitor.scale) : 1
      // VMConnect renders the guest desktop at the host DPI scale. Fit the
      // logical (DPI-adjusted) screen area minus window chrome so the whole
      // desktop stays visible on high-DPI secondary displays.
      const logicalWidth = Math.floor(bounds.width / scale) - 16
      const logicalHeight = Math.floor(bounds.height / scale) - 64
      const best = chooseGuestMode(Math.max(1, logicalWidth), Math.max(1, logicalHeight))
      if (best) return { ...best, source: 'auto-secondary' }
    }
  }
  return { width: 1920, height: 1080, source: 'auto-default' }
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
