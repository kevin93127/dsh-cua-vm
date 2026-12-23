#requires -Version 5.1
<#
Manage the optional host-visible VMConnect window for the CUA VM.

Actions:
  show    Open VMConnect for the VM if needed, bring it up and place it at the
          requested screen rectangle. With no -Bounds, the rectangle is
          computed from the selected screen's work area and -Anchor.
  hide    Close VMConnect windows showing this VM.
  status  Print JSON describing the current VMConnect window, if any.

The window is a VMConnect *basic session* (the guest must have
DisableEnhancedSessionConsoleConnection=1 and have rebooted); it shows the
same interactive console session the guest agent runs in.

Output is one JSON object on stdout; exit code 0 on success.
#>
[CmdletBinding()]
param(
  [ValidateSet('show', 'hide', 'status', 'monitors')]
  [string]$Action = 'show',
  [string]$VmName = 'DSH-CUA-PoC',
  [ValidateSet('top-left', 'top-right', 'bottom-left', 'bottom-right', 'center')]
  [string]$Anchor = 'bottom-right',
  [int]$Width = 640,
  [int]$Height = 360,
  [int]$Margin = 16,
  [string]$Screen = 'primary',
  [switch]$AlwaysOnTop,
  [switch]$Fill,
  [string]$Bounds = '',
  # Keep an existing VMConnect window exactly where the user placed it.
  [switch]$PreserveExisting
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}

try {
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class CuaVmWindowNative {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
  [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr hmon, int dpiType, out uint dpiX, out uint dpiY);
}
'@
  # Use physical pixels consistently (important with mixed-DPI / virtual
  # displays). Fall back to system-DPI awareness on older Windows.
  try { [void][CuaVmWindowNative]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch {
    try { [void][CuaVmWindowNative]::SetProcessDPIAware() } catch {}
  }
  Add-Type -AssemblyName System.Windows.Forms

  function Find-Screen([string]$Selector) {
    $screens = @([System.Windows.Forms.Screen]::AllScreens)
    if (-not $Selector -or $Selector -eq 'primary') { return [System.Windows.Forms.Screen]::PrimaryScreen }
    if ($Selector -eq 'auto-secondary') {
      return $screens | Where-Object { -not $_.Primary } | Select-Object -First 1
    }
    if ($Selector -match '^\d+$') {
      $idx = [int]$Selector
      if ($idx -ge 0 -and $idx -lt $screens.Count) { return $screens[$idx] }
      return $null
    }
    return $screens | Where-Object {
      $_.DeviceName.EndsWith($Selector, [System.StringComparison]::OrdinalIgnoreCase)
    } | Select-Object -First 1
  }

  function Find-VmWindow {
    # MainWindowTitle is localized (e.g. "localhost 上的 X - 虚拟机连接" or
    # "X on localhost - Virtual Machine Connection"), so match only the VM name.
    $procs = @(Get-Process -Name vmconnect -ErrorAction SilentlyContinue | Where-Object {
        $_.MainWindowHandle -ne [IntPtr]::Zero -and $_.MainWindowTitle -and
        $_.MainWindowTitle.IndexOf($VmName, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
      })
    return $procs | Select-Object -First 1
  }

  function Get-MonitorScale([System.Windows.Forms.Screen]$screen) {
    try {
      $pt = New-Object CuaVmWindowNative+POINT
      $pt.X = $screen.Bounds.Left + 10
      $pt.Y = $screen.Bounds.Top + 10
      $hmon = [CuaVmWindowNative]::MonitorFromPoint($pt, 2)
      $dx = [uint32]0; $dy = [uint32]0
      $hr = [CuaVmWindowNative]::GetDpiForMonitor($hmon, 0, [ref]$dx, [ref]$dy)
      if ($hr -eq 0 -and $dx -gt 0) { return [double]$dx / 96.0 }
    } catch {}
    return 1.0
  }

  function Get-WindowInfo([System.Diagnostics.Process]$p) {
    $r = New-Object CuaVmWindowNative+RECT
    [void][CuaVmWindowNative]::GetWindowRect($p.MainWindowHandle, [ref]$r)
    return [pscustomobject]@{
      pid = $p.Id
      hwnd = [int64]$p.MainWindowHandle
      title = $p.MainWindowTitle
      visible = [bool][CuaVmWindowNative]::IsWindowVisible($p.MainWindowHandle)
      rect = [pscustomobject]@{ x = $r.Left; y = $r.Top; width = $r.Right - $r.Left; height = $r.Bottom - $r.Top }
    }
  }

  if ($Action -eq 'monitors') {
    $ordered = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object @{ Expression = { if ($_.Primary) { 0 } else { 1 } } }, DeviceName)
    $monitors = @()
    $i = 0
    foreach ($s in $ordered) {
      $scale = Get-MonitorScale $s
      $monitors += [pscustomobject]@{
        index = $i
        id = $s.DeviceName.Split('\')[-1]
        device = $s.DeviceName
        primary = [bool]$s.Primary
        dpi = [int][Math]::Round($scale * 96)
        scale = [Math]::Round($scale, 3)
        bounds = [pscustomobject]@{ x = $s.Bounds.X; y = $s.Bounds.Y; width = $s.Bounds.Width; height = $s.Bounds.Height }
        workingArea = [pscustomobject]@{ x = $s.WorkingArea.X; y = $s.WorkingArea.Y; width = $s.WorkingArea.Width; height = $s.WorkingArea.Height }
      }
      $i++
    }
    [pscustomobject]@{ ok = $true; action = 'monitors'; monitors = $monitors } | ConvertTo-Json -Depth 7 -Compress | ForEach-Object { [Console]::Out.Write($_) }
    exit 0
  }

  if ($Action -eq 'status') {
    $p = Find-VmWindow
    if ($null -eq $p) {
      [Console]::Out.Write((@{ ok = $true; action = 'status'; found = $false } | ConvertTo-Json -Compress))
      exit 0
    }
    $info = Get-WindowInfo $p
    [Console]::Out.Write((@{ ok = $true; action = 'status'; found = $true; window = $info } | ConvertTo-Json -Depth 6 -Compress))
    exit 0
  }

  if ($Action -eq 'hide') {
    $procs = @(Get-Process -Name vmconnect -ErrorAction SilentlyContinue | Where-Object {
        $_.MainWindowHandle -ne [IntPtr]::Zero -and $_.MainWindowTitle -and
        $_.MainWindowTitle.IndexOf($VmName, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
      })
    $closed = 0
    foreach ($p in $procs) {
      try {
        [void]$p.CloseMainWindow()
        if (-not $p.WaitForExit(2000)) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
        $closed++
      } catch {
        try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {}
      }
    }
    [Console]::Out.Write((@{ ok = $true; action = 'hide'; closed = $closed } | ConvertTo-Json -Compress))
    exit 0
  }

  # ---- show ----
  $vmConnect = Join-Path $env:WINDIR 'System32\vmconnect.exe'
  if (-not (Test-Path -LiteralPath $vmConnect)) {
    throw "vmconnect.exe not found at $vmConnect (Hyper-V VMConnect is required)"
  }

  function Resolve-TargetRect {
    if ($Fill) {
      $fillScreen = Find-Screen $Screen
      if ($null -eq $fillScreen) {
        if ($Screen -eq 'auto-secondary' -or -not $Screen) { throw 'No secondary display detected' }
        throw "Screen '$Screen' was not found"
      }
      if ($Screen -eq 'auto-secondary' -and $fillScreen.Primary) { throw 'No secondary display detected' }
      return [pscustomobject]@{
        x = $fillScreen.Bounds.X; y = $fillScreen.Bounds.Y
        width = $fillScreen.Bounds.Width; height = $fillScreen.Bounds.Height
        anchor = 'fill'; screen = $fillScreen.DeviceName
      }
    }
    if ($Bounds -and $Bounds.Trim()) {
      if ($Bounds -notmatch '^\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(\d{2,5})\s*,\s*(\d{2,5})\s*$') {
        throw "Invalid -Bounds '$Bounds'; expected 'x,y,width,height'"
      }
      return [pscustomobject]@{
        x = [int]$Matches[1]; y = [int]$Matches[2]; width = [int]$Matches[3]; height = [int]$Matches[4]
        anchor = 'bounds'; screen = 'custom'
      }
    }
    $scr = Find-Screen $Screen
    if ($null -eq $scr) { $scr = [System.Windows.Forms.Screen]::PrimaryScreen }
    $wa = $scr.WorkingArea
    $w = [Math]::Min([Math]::Max($Width, 160), [Math]::Max(160, $wa.Width))
    $h = [Math]::Min([Math]::Max($Height, 120), [Math]::Max(120, $wa.Height))
    $m = [Math]::Max($Margin, 0)
    $x = $wa.Left; $y = $wa.Top
    switch ($Anchor) {
      'top-left'    { $x = $wa.Left + $m; $y = $wa.Top + $m }
      'top-right'   { $x = $wa.Right - $w - $m; $y = $wa.Top + $m }
      'bottom-left' { $x = $wa.Left + $m; $y = $wa.Bottom - $h - $m }
      'center'      { $x = $wa.Left + [int](($wa.Width - $w) / 2); $y = $wa.Top + [int](($wa.Height - $h) / 2) }
      default       { $x = $wa.Right - $w - $m; $y = $wa.Bottom - $h - $m }
    }
    $x = [Math]::Min([Math]::Max($x, $wa.Left), [Math]::Max($wa.Left, $wa.Right - $w))
    $y = [Math]::Min([Math]::Max($y, $wa.Top), [Math]::Max($wa.Top, $wa.Bottom - $h))
    return [pscustomobject]@{ x = $x; y = $y; width = $w; height = $h; anchor = $Anchor; screen = $scr.DeviceName }
  }

  $target = Resolve-TargetRect
  $created = $false
  $p = Find-VmWindow
  if ($null -eq $p) {
    $quotedName = '"' + $VmName.Replace('"', '') + '"'
    $proc = Start-Process -FilePath $vmConnect -ArgumentList @('localhost', $quotedName) -PassThru
    $deadline = (Get-Date).AddSeconds(20)
    do {
      Start-Sleep -Milliseconds 300
      $p = Find-VmWindow
      if ($null -eq $p) {
        $p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
      }
    } while ($null -eq $p -and (Get-Date) -lt $deadline)
    if ($null -eq $p) { throw "vmconnect did not create a window for '$VmName' within 20s" }
    $created = $true
    # The VMConnect window accepts placement only after its connection/desktop
    # handshake; applying a rectangle during that phase is ignored or snapped
    # back. Give it a moment, then the loop below converges.
    Start-Sleep -Seconds 6
  }

  if (-not $created -and $PreserveExisting) {
    [pscustomobject]@{
      ok = $true
      action = 'show'
      created = $false
      preserved = $true
      alwaysOnTop = [bool]$AlwaysOnTop
      target = $target
      window = Get-WindowInfo $p
    } | ConvertTo-Json -Depth 7 -Compress | ForEach-Object { [Console]::Out.Write($_) }
    exit 0
  }

  $after = if ($AlwaysOnTop) { [IntPtr](-1) } else { [IntPtr](-2) }  # HWND_TOPMOST / HWND_NOTOPMOST
  # Mixed-DPI hosts: a VMConnect window restored on a high-DPI monitor keeps
  # that monitor's minimum track size until it is moved fully onto the target
  # monitor. For bottom-right placements, park it at the target monitor's
  # top-left first (with the requested size), let the DPI context switch, then
  # apply the real bottom-right rectangle below.
  if ($target.anchor -eq 'bottom-right') {
    $targetScreen = Find-Screen $Screen
    if ($null -eq $targetScreen) { $targetScreen = [System.Windows.Forms.Screen]::PrimaryScreen }
    $tb = $targetScreen.Bounds
    $cur = Get-WindowInfo $p
    $inside = ($cur.rect.x -ge $tb.Left -and $cur.rect.y -ge $tb.Top -and
      ($cur.rect.x + $cur.rect.width) -le $tb.Right -and ($cur.rect.y + $cur.rect.height) -le $tb.Bottom)
    if (-not $inside) {
      $parkM = [Math]::Max($Margin, 0)
      [void][CuaVmWindowNative]::ShowWindow($p.MainWindowHandle, 4)  # SW_SHOWNOACTIVATE
      [void][CuaVmWindowNative]::SetWindowPos($p.MainWindowHandle, $after,
        $tb.Left + $parkM, $tb.Top + $parkM, $target.width, $target.height, 0x0050)
      Start-Sleep -Milliseconds 650
      $p.Refresh()
    }
  }

  # VMConnect restores its remembered placement and applies its own initial
  # sizing while the guest desktop is still connecting. Keep reapplying the
  # requested rectangle until it sticks (up to ~18s on a fresh launch).
  $deadline = (Get-Date).AddSeconds(18)
  $matched = $false
  $attempt = 0
  do {
    $p.Refresh()
    if ($p.HasExited) { throw 'vmconnect exited before the window could be positioned' }
    $hwnd = $p.MainWindowHandle
    # VMConnect can ignore the first resize right after a monitor/DPI or
    # connection transition while accepting a subsequent one. Alternate the
    # requested size slightly so a clamped first attempt does not leave the
    # loop retrying an identical target forever.
    $reqW = $target.width
    $reqH = $target.height
    $reqX = $target.x
    $reqY = $target.y
    if ($attempt % 2 -eq 1 -and $target.anchor -ne 'fill') {
      $reqW = $target.width + 160
      $reqH = $target.height + 90
      # Keep the intermediate rectangle anchored to the same corner so the
      # first post-monitor-change attempt is a valid, different placement.
      if ($target.anchor -eq 'bottom-right') {
        $reqX = $target.x - 160
        $reqY = $target.y - 90
      }
    }
    [void][CuaVmWindowNative]::ShowWindow($hwnd, 4)  # SW_SHOWNOACTIVATE
    $ok = [CuaVmWindowNative]::SetWindowPos($hwnd, $after, $reqX, $reqY, $reqW, $reqH, 0x0050)  # SWP_NOACTIVATE | SWP_SHOWWINDOW
    if (-not $ok) { throw "SetWindowPos failed for hwnd $hwnd" }
    Start-Sleep -Milliseconds 450
    $p.Refresh()
    $info = Get-WindowInfo $p
    $matched = ($info.rect.x -eq $target.x -and $info.rect.y -eq $target.y -and
      [Math]::Abs($info.rect.width - $target.width) -le 2 -and [Math]::Abs($info.rect.height - $target.height) -le 2)
    $attempt++
  } while (-not $matched -and (Get-Date) -lt $deadline)

  # A freshly launched topmost VMConnect window can remain behind the DSH
  # window until it is activated once. Raise it once, then reapply the target
  # rectangle (activation may restore a remembered size). The user opted into
  # visible mode, so this one-time focus change is expected.
  [void][CuaVmWindowNative]::ShowWindow($p.MainWindowHandle, 5)  # SW_SHOW
  [void][CuaVmWindowNative]::SetWindowPos($p.MainWindowHandle, $after, $target.x, $target.y, $target.width, $target.height, 0x0040)  # SWP_SHOWWINDOW
  [void][CuaVmWindowNative]::SetForegroundWindow($p.MainWindowHandle)
  Start-Sleep -Milliseconds 450
  [void][CuaVmWindowNative]::SetWindowPos($p.MainWindowHandle, $after, $target.x, $target.y, $target.width, $target.height, 0x0010)  # SWP_NOACTIVATE
  Start-Sleep -Milliseconds 250

  $info = Get-WindowInfo $p
  $matched = ($info.rect.x -eq $target.x -and $info.rect.y -eq $target.y -and
    [Math]::Abs($info.rect.width - $target.width) -le 2 -and [Math]::Abs($info.rect.height - $target.height) -le 2)
  [pscustomobject]@{
    ok = $true
    action = 'show'
    created = $created
    matched = [bool]$matched
    alwaysOnTop = [bool]$AlwaysOnTop
    target = $target
    window = $info
  } | ConvertTo-Json -Depth 7 -Compress | ForEach-Object { [Console]::Out.Write($_) }
  exit 0
} catch {
  [pscustomobject]@{ ok = $false; action = $Action; error = $_.Exception.Message } | ConvertTo-Json -Compress | ForEach-Object { [Console]::Out.Write($_) }
  exit 1
}
