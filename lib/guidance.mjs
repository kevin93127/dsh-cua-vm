/**
 * Model guidance for the VM-backed Windows CUA provider.
 * Mirrors dsh-cua-windows guidance, with a short VM-specific preface.
 */
export const DEFAULT_INPUT_GAP = {
  show: 'off',
  activate: { quietForMs: 1000, maxWaitMs: 4000, events: 'keyboard' },
  useSystemInput: { quietForMs: 500, maxWaitMs: 1000, events: 'all' },
}

const PLATFORM_GUIDANCE = 'This Computer Use provider targets a dedicated Windows 10/11 virtual machine (VM), not the host desktop. Host keyboard, mouse, foreground windows and clipboard are not affected by these operations. If the guest is locked or the VM is unavailable, the operation fails; never fall back to operating the host.'
  + '\n\nWindows: accessibility tree operations are available only at window level. Simulated mouse and keyboard input are available at window level. Supported modifiers: ctrl, alt, shift, win. control is an alias for ctrl.'

const methodDetails = new Map([
  ['cua.listApps', 'Windows aggregates applications from eligible visible top-level windows in the current Windows session (here: the guest VM).'],
  ['cua.getApp', 'Pass an exact id from listApps or findApps, or an existing absolute .exe path. After consent, applications with isRunning: false are launched. Application windows may take a few seconds to appear after launch and may belong to a different application ID. Refresh getWindows after a short wait; use listApps or findApps to locate and select the owning application when needed, then choose its window.'],
  ['cua.findApps', 'Windows searches installed applications listed in StartApps. This list may be incomplete; if an application is not found, ask the user for its location. An absolute .exe path can also be queried directly.'],
  ['app.launch', 'A single-instance application may only activate its existing instance. The launched instance may be associated with a different application ID.'],
  ['getAccessibilityTree', 'Set the node count or depth for one read. Windows accepts maxElements from 1 to 10000 and maxDepth from 1 to 100. Omitted limits use the provider settings; maxDepth=1 includes only the window root. If the tree is truncated, select a narrower window or increase the relevant limit. includeMenus expands menu contents. Element IDs are UI Automation RuntimeIds formatted as slash-separated integer strings, such as "12/345/6". Pass the complete string unchanged as elementId. Each element lists all its supported patterns, not action names. Disabled is an observed state, not a prohibition on attempting an operation.'],
  ['listActions', 'Actions use case-sensitive Pattern.Action names, such as "Invoke.Invoke", "Toggle.Toggle", and "ExpandCollapse.Expand". Each pattern has a known set of native UI Automation operations. One pattern can expose multiple actions. Use a known operation of an advertised pattern directly; call listActions when you need to confirm the exposed operations. Query methods are not exposed through performAction.'],
  ['invoke', 'The provider chooses default action for well-known patterns. A failed operation is not retried through another pattern or simulated input.'],
  ['typeText', 'Type literal text at the app\'s current focus. Sends text one UTF-16 code unit at a time; surrogate pairs and multi-code-point characters or sequences may not be supported, and target programs may not respond to line breaks or other control characters.'],
  ['paste', 'Write text or HTML to the system clipboard of the guest VM, overwriting its contents without restoring them, and send Ctrl+V to the target window as the paste convention. The host clipboard is not used.'],
  ['performAction', 'Use the exact Pattern.Action name. Omit argument or pass null for a parameter-free operation. Pass a single parameter as its direct JSON value; pass multiple parameters as an object using their native names. Enum values use their exact names as strings. Examples: await win.performAction(id, "Value.SetValue", "hello"); await win.performAction(id, "Window.SetWindowVisualState", "Normal"); await win.performAction(id, "Transform.Resize", { width: 800, height: 600 }).'],
])

const backgroundInputNotes = `Windows posts background keyboard and mouse input via PostMessage. Known limits:
- Simulated keyboard does not support UWP applications because AttachThreadInput is unavailable.
- Modifier and multi-key combinations can be unreliable because of PostMessage limits.
- Simulated mouse does not support UI frameworks with EnableMouseInPointer enabled, including UWP, WPF, and WinUI; Chromium-based applications are known to work.`
const systemInputNotes = `With useSystemInput: true, Windows posts system input via SendInput INSIDE THE GUEST VM. It cannot move the host pointer or send host keyboard input. Known limits:
- Input may not be received when focus changes mid-operation in the guest.
- Raw-input enabled games do not process SendInput.`

export function buildGuidance({ COMMON_GUIDANCE, PLATFORM_INPUT_NOTES, inputGap = DEFAULT_INPUT_GAP }) {
  const catalog = `${PLATFORM_GUIDANCE}

${COMMON_GUIDANCE.replace(/^CuaAppInfo = .*$/m,
  '$& Windows application IDs are opaque selectors. Copy the returned id unchanged; do not construct an ID from an application name or executable. An executable hosting multiple applications requires a specific returned id. Windows records have identity: null.')
  .replace(/^- ([\w.]+)\(.*$/gm, (entry, method) => {
    const detail = methodDetails.get(method)
    if (!detail) return entry
    if (method === 'getAccessibilityTree' || method === 'typeText' || method === 'paste') return `${entry.replace(/ — .*$/, '')} — ${detail}`
    return `${entry} ${detail}`
  })}`

  return function windowsGuidance(systemInput, activityEnabled = false) {
    const notes = systemInput ? `${backgroundInputNotes}\n${systemInputNotes}` : backgroundInputNotes
    const requirement = (action, gap) => {
      const input = gap.events === 'keyboard' ? 'keyboard' : 'desktop'
      return `- ${action} requires ${gap.quietForMs} ms without ${input} input and waits up to ${gap.maxWaitMs} ms.`
    }
    const waiting = [
      'Before dispatch, the guest checks for a quiet interval. If input is recent, it checks again at the interval shown below and once at the deadline.',
      '',
    ]
    if (inputGap.show === 'off') waiting.push('- `show()` does not wait for an input gap.')
    else waiting.push(requirement('`show()`', inputGap.show))
    waiting.push(requirement('`activate()`', inputGap.activate),
      requirement('A Windows `typeText()`, `paste()` or `scroll()` call', inputGap.useSystemInput))
    if (systemInput) waiting.push(`${requirement('An action using `useSystemInput: true`', inputGap.useSystemInput)} Explicit releases skip this check.`)
    waiting.push('', 'Application launch uses the activate() policy because Windows may bring the application to the foreground.',
      'USER_ACTIVE means the helper exhausted the wait budget and the action was not dispatched. Continue with background work if possible, or wait for the user before retrying.',
      'FOREGROUND_DENIED means the guest desktop refused focus for the target. The VM provider has no human at the guest to click the window; report the problem instead of retrying system input blindly.')
    const paragraphs = [catalog.replace(PLATFORM_INPUT_NOTES, `${notes}\n\n`), waiting.join('\n')]
    if (activityEnabled) paragraphs.push('After you read or act on a window, a notice identifies the first subsequent interaction by another agent or external input during its watch interval. Check the window before using an earlier observation.')
    return paragraphs.join('\n\n')
  }
}
