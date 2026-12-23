/**
 * VM internet access (WinNAT) settings shared by the settings API and setup.
 * Default is host-only: internet access is opt-in from the settings page.
 */
import fs from 'node:fs'
import path from 'node:path'

export const DEFAULT_NETWORK = {
  internet: false,
  gateway: '192.168.250.1',
  dns: ['223.5.5.5', '1.1.1.1'],
  proxy: { mode: 'direct', host: '', port: 0 },
}

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
const PROXY_MODES = ['direct', 'host', 'custom']

function validIpv4(value) {
  if (typeof value !== 'string' || !IPV4.test(value.trim())) return false
  return value.trim().split('.').every((part) => Number(part) >= 0 && Number(part) <= 255)
}

export function normalizeNetwork(raw = {}) {
  const gateway = validIpv4(raw?.gateway) ? raw.gateway.trim() : DEFAULT_NETWORK.gateway
  const inputDns = Array.isArray(raw?.dns) ? raw.dns : []
  const dns = [...new Set(inputDns.filter(validIpv4).map((item) => item.trim()))].slice(0, 4)
  const rawProxy = raw?.proxy && typeof raw.proxy === 'object' ? raw.proxy : {}
  const mode = PROXY_MODES.includes(rawProxy.mode) ? rawProxy.mode : 'direct'
  const port = Number.isInteger(Number(rawProxy.port)) && Number(rawProxy.port) >= 1 && Number(rawProxy.port) <= 65535 ? Number(rawProxy.port) : 0
  const host = typeof rawProxy.host === 'string' ? rawProxy.host.trim() : ''
  return {
    internet: raw?.internet === true,
    gateway,
    dns: dns.length > 0 ? dns : [...DEFAULT_NETWORK.dns],
    proxy: { mode, host: mode === 'custom' ? host : '', port: mode === 'custom' ? port : 0 },
  }
}

export function networkFile(stateDir) {
  return path.join(stateDir, 'network.json')
}

export function readSavedNetwork(stateDir) {
  try {
    const value = JSON.parse(fs.readFileSync(networkFile(stateDir), 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return normalizeNetwork(value)
  } catch {
    return null
  }
}

export function writeSavedNetwork(stateDir, raw) {
  const network = normalizeNetwork(raw)
  fs.mkdirSync(stateDir, { recursive: true })
  const file = networkFile(stateDir)
  const tmp = file + '.tmp-' + process.pid
  fs.writeFileSync(tmp, JSON.stringify(network, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
  return network
}
