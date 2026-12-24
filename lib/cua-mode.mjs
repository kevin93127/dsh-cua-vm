/**
 * Host-side CUA target mode shared by the provider, settings API and UI.
 *
 * auto   - prefer the VM; allow task-level temporary host switching via cua_target
 * vm     - always stay on the VM; host switching is disabled
 * manual - target changes only from the settings page; no automatic switching
 */
import fs from 'node:fs'
import path from 'node:path'

export const CUA_MODES = ['auto', 'vm', 'manual']
export const DEFAULT_CUA_MODE = 'auto'

export function normalizeCuaMode(value) {
  return CUA_MODES.includes(value) ? value : DEFAULT_CUA_MODE
}

export function cuaModeFile(stateDir) {
  return path.join(stateDir, 'cua-mode.json')
}

export function readSavedCuaMode(stateDir) {
  try {
    const value = JSON.parse(fs.readFileSync(cuaModeFile(stateDir), 'utf8'))
    return normalizeCuaMode(value?.mode)
  } catch {
    return DEFAULT_CUA_MODE
  }
}

export function writeSavedCuaMode(stateDir, mode) {
  const value = normalizeCuaMode(mode)
  fs.mkdirSync(stateDir, { recursive: true })
  const file = cuaModeFile(stateDir)
  const tmp = file + '.tmp-' + process.pid
  fs.writeFileSync(tmp, JSON.stringify({ mode: value }, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
  return value
}
