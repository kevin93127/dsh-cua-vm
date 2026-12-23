/** Shared process-local state between the provider plugin and the always-on settings API plugin. */
const KEY = '__dshCuaVmShared_v1'

export function getShared() {
  if (!globalThis[KEY]) {
    globalThis[KEY] = {
      providerActive: false,
      enabled: false,
      installed: false,
      checking: false,
      lastError: null,
      checkedAt: null,
      installedAt: null,
      lastState: null,
      lifecycle: null,
      options: null,
      checkGate: null,
      lastSetupSession: null,
      networkState: null,
      guestSettingsState: null,
      guestDisplayState: null,
      sharedFolderState: null,
    }
  }
  return globalThis[KEY]
}
