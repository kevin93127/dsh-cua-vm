#requires -Version 5.1
<#
Guest display/timezone/UAC helper for the CUA VM settings page.

Actions (all via the existing host->guest SSH key):
  status          Current guest resolution, timezone and EnableLUA value.
  set-resolution  Change the guest primary display mode (Hyper-V Video modes).
  set-timezone    tzutil /s <Windows timezone id>; 'host' follows the host.
  set-uac         Set HKLM EnableLUA to 0 (UAC off) or 1 (UAC on). A guest
                  reboot is required before the change takes effect.

Output: one JSON object on the last stdout line. Exit code 0 on success.
#>
[CmdletBinding()]
param(
  [ValidateSet('status', 'set-resolution', 'set-timezone', 'set-uac')]
  [string]$Action = 'status',
  [string]$VmName = 'DSH-CUA-PoC',
  [string]$SshHost = '192.168.250.10',
  [int]$SshPort = 22,
  [string]$SshUser = 'cua',
  [string]$KeyFile = $(if ($env:DSH_HOME) { Join-Path $env:DSH_HOME 'cua-vm\ssh\id_ed25519' } else { Join-Path $env:APPDATA 'dsh-desktop\harness\cua-vm\ssh\id_ed25519' }),
  [string]$KnownHostsFile = $(if ($env:DSH_HOME) { Join-Path $env:DSH_HOME 'cua-vm\ssh\known_hosts' } else { Join-Path $env:APPDATA 'dsh-desktop\harness\cua-vm\ssh\known_hosts' }),
  [string]$SshExe = 'C:\Windows\System32\OpenSSH\ssh.exe',
  [int]$Width = 0,
  [int]$Height = 0,
  [string]$TimezoneId = '',
  [ValidateSet('0', '1')]
  [string]$EnableLUA = '1'
)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}

function Emit-Result([object]$Value, [int]$ExitCode) {
  [Console]::Out.Write(($Value | ConvertTo-Json -Depth 8 -Compress))
  exit $ExitCode
}

function Invoke-GuestPowerShell([string]$ScriptText) {
  $sshArgs = @('-i', $KeyFile, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', "UserKnownHostsFile=$KnownHostsFile", '-o', 'ConnectTimeout=8', '-o', 'LogLevel=ERROR',
    '-p', [string]$SshPort, "$SshUser@$SshHost")
  try {
    $guestFile = 'C:\cua-vm\_cua-task-' + [Guid]::NewGuid().ToString('N') + '.ps1'
    $ScriptText | & $SshExe @sshArgs ('cmd.exe /c "more > ' + $guestFile + '"') 2>&1 | Out-Null
    $raw = & $SshExe @sshArgs ('powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $guestFile + '"') 2>&1 | Out-String
    $code = $LASTEXITCODE
    & $SshExe @sshArgs ('cmd.exe /c "del "' + $guestFile + '""') 2>&1 | Out-Null
    $line = @($raw -split "`r?`n" | Where-Object { $_.Trim().StartsWith('{') }) | Select-Object -Last 1
    if (-not $line) {
      return [ordered]@{ ok = $false; error = ('No JSON from guest PowerShell (ssh exit ' + $code + '): ' + ($raw.Trim() -replace '\s+', ' ')).Substring(0, [Math]::Min(300, ($raw.Trim() -replace '\s+', ' ').Length)) }
    }
    return ($line.Trim() | ConvertFrom-Json)
  } catch {
    return [ordered]@{ ok = $false; error = ('Guest SSH/PowerShell failed: ' + $_.Exception.Message) }
  }
}

function Invoke-GuestConsoleTask([string]$ScriptText) {
  $sshArgs = @('-i', $KeyFile, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', "UserKnownHostsFile=$KnownHostsFile", '-o', 'ConnectTimeout=8', '-o', 'LogLevel=ERROR',
    '-p', [string]$SshPort, "$SshUser@$SshHost")
  $id = [Guid]::NewGuid().ToString('N')
  $taskName = 'CUA-Task-' + $id.Substring(0, 10)
  $guestFile = 'C:\cua-vm\_cua-task-' + $id + '.ps1'
  $guestOut = 'C:\cua-vm\_cua-task-' + $id + '.out'
  $guestCmd = 'C:\cua-vm\_cua-task-' + $id + '.cmd'
  $script = $ScriptText.Replace('@@OUTFILE@@', $guestOut)
  try {
    $script | & $SshExe @sshArgs ('cmd.exe /c "more > ' + $guestFile + '"') 2>&1 | Out-Null
    $wrapper = '@echo off' + "`r`n" + 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $guestFile + '"' + "`r`n"
    $wrapper | & $SshExe @sshArgs ('cmd.exe /c "more > ' + $guestCmd + '"') 2>&1 | Out-Null
    $create = 'schtasks.exe /create /tn ' + $taskName + ' /tr ' + $guestCmd + ' /sc once /st 23:59 /ru ' + $SshUser + ' /it /rl highest /f'
    $createOut = & $SshExe @sshArgs $create 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { return [ordered]@{ ok = $false; error = ('schtasks create failed: ' + ($createOut.Trim() -replace '\s+', ' ')) } }
    $runOut = & $SshExe @sshArgs ('schtasks.exe /run /tn "' + $taskName + '"') 2>&1 | Out-String
    for ($i = 0; $i -lt 30; $i++) {
      Start-Sleep -Milliseconds 500
      $text = & $SshExe @sshArgs ('cmd.exe /c "type "' + $guestOut + '" 2>nul"') 2>&1 | Out-String
      if ($text.Trim().StartsWith('{')) {
        try { return ($text.Trim() | ConvertFrom-Json) } catch {}
      }
    }
    return [ordered]@{ ok = $false; error = 'console task produced no result' }
  } finally {
    & $SshExe @sshArgs ('schtasks.exe /delete /tn "' + $taskName + '" /f') 2>&1 | Out-Null
    & $SshExe @sshArgs ('cmd.exe /c "del "' + $guestFile + '""') 2>&1 | Out-Null
    & $SshExe @sshArgs ('cmd.exe /c "del "' + $guestOut + '""') 2>&1 | Out-Null
    & $SshExe @sshArgs ('cmd.exe /c "del "' + $guestCmd + '""') 2>&1 | Out-Null
  }
}

$statusScript = @'
$ErrorActionPreference = 'Stop'
try {
  $video = Get-CimInstance Win32_VideoController | Select-Object -First 1
  $tz = (& tzutil /g 2>$null | Out-String).Trim()
  $uac = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -Name EnableLUA -ErrorAction SilentlyContinue).EnableLUA
  $dpi = (Get-ItemProperty 'HKCU:\Control Panel\Desktop\WindowMetrics' -Name AppliedDPI -ErrorAction SilentlyContinue).AppliedDPI
  [Console]::Out.Write(([ordered]@{
    ok = $true; width = [int]$video.CurrentHorizontalResolution; height = [int]$video.CurrentVerticalResolution;
    timezoneId = $tz; enableLua = $(if ($null -ne $uac) { [int]$uac } else { $null });
    dpi = $(if ($null -ne $dpi) { [int]$dpi } else { 96 })
  } | ConvertTo-Json -Compress))
} catch {
  $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
  [Console]::Out.Write(([ordered]@{ ok = $false; error = $msg } | ConvertTo-Json -Compress))
  exit 1
}
'@
$resolutionScript = @'
$ErrorActionPreference = 'Stop'
$out = '@@OUTFILE@@'
try {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CuaVmDisplay {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Ansi)] public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmDeviceName;
    public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra; public int dmFields;
    public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
    public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight; public int dmDisplayFlags; public int dmDisplayFrequency;
    public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType; public int dmReserved1; public int dmReserved2; public int dmPanningWidth; public int dmPanningHeight;
  }
  [DllImport("user32.dll", CharSet=CharSet.Ansi)] public static extern bool EnumDisplaySettings(string deviceName, int modeNum, ref DEVMODE devMode);
  [DllImport("user32.dll", CharSet=CharSet.Ansi)] public static extern int ChangeDisplaySettingsEx(string deviceName, ref DEVMODE devMode, IntPtr hwnd, uint flags, IntPtr lParam);
  public static bool Supported(int w, int h) {
    for (int i=0;;i++){ var dm=new DEVMODE(); dm.dmSize=(short)Marshal.SizeOf(typeof(DEVMODE)); if(!EnumDisplaySettings(null,i,ref dm)) break; if(dm.dmPelsWidth==w && dm.dmPelsHeight==h) return true; }
    return false;
  }
  public static int Set(int w, int h) {
    if (!Supported(w, h)) return -2;
    var cur=new DEVMODE(); cur.dmSize=(short)Marshal.SizeOf(typeof(DEVMODE)); if(!EnumDisplaySettings(null,-1,ref cur)) return -99;
    cur.dmFields = 0x80000 | 0x100000;
    cur.dmPelsWidth = w; cur.dmPelsHeight = h;
    return ChangeDisplaySettingsEx(null, ref cur, IntPtr.Zero, 0x1, IntPtr.Zero);
  }
}
"@
  $w = @@WIDTH@@; $h = @@HEIGHT@@
  $change = [CuaVmDisplay]::Set($w, $h)
  Start-Sleep -Milliseconds 2200
  $video = Get-CimInstance Win32_VideoController | Select-Object -First 1
  $actual = ([string]$video.CurrentHorizontalResolution + 'x' + [string]$video.CurrentVerticalResolution)
  $ok = ($change -eq 0) -and ($actual -eq ($w.ToString() + 'x' + $h.ToString()))
  $result = [ordered]@{ ok = $ok; requested = ($w.ToString() + 'x' + $h.ToString()); actual = $actual; changeResult = [int]$change; sessionId = (Get-Process -Id $PID).SessionId }
  if (-not $ok) { $result.error = $(if ($change -eq -2) { 'Resolution mode is not available; set VM video to Maximum 2560x1600 while the VM is off, or choose another mode' } else { 'Resolution change did not apply' }) }
  [IO.File]::WriteAllText($out, ($result | ConvertTo-Json -Compress), [Text.Encoding]::ASCII)
} catch {
  $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
  [IO.File]::WriteAllText($out, ([ordered]@{ ok = $false; error = $msg } | ConvertTo-Json -Compress), [Text.Encoding]::ASCII)
}
'@
$timezoneScript = @'
$ErrorActionPreference = 'Stop'
try {
  $id = '@@TZ@@'
  $before = (& tzutil /g 2>$null | Out-String).Trim()
  $out = (& tzutil /s $id 2>&1 | Out-String).Trim()
  $code = $LASTEXITCODE
  $after = (& tzutil /g 2>$null | Out-String).Trim()
  $ok = ($code -eq 0) -and ($after -eq $id)
  $result = [ordered]@{ ok = $ok; before = $before; requested = $id; timezoneId = $after }
  if (-not $ok) { $result.error = ($out -replace '[^\x20-\x7E]', '?') }
  [Console]::Out.Write(($result | ConvertTo-Json -Compress))
  if (-not $ok) { exit 1 }
} catch {
  $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
  [Console]::Out.Write(([ordered]@{ ok = $false; error = $msg } | ConvertTo-Json -Compress))
  exit 1
}
'@

$uacScript = @'
$ErrorActionPreference = 'Stop'
try {
  $key = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'
  $target = @@ENABLELUA@@
  $before = (Get-ItemProperty -Path $key -Name EnableLUA -ErrorAction SilentlyContinue).EnableLUA
  Set-ItemProperty -Path $key -Name EnableLUA -Value $target -Type DWord
  $after = (Get-ItemProperty -Path $key -Name EnableLUA).EnableLUA
  $ok = ([int]$after -eq $target)
  $result = [ordered]@{ ok = $ok; before = $(if ($null -ne $before) { [int]$before } else { $null }); enableLua = [int]$after; needsReboot = ([int]$after -eq $target -and ($null -eq $before -or [int]$before -ne $target)) }
  if (-not $ok) { $result.error = 'EnableLUA did not change' }
  [Console]::Out.Write(($result | ConvertTo-Json -Compress))
  if (-not $ok) { exit 1 }
} catch {
  $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
  [Console]::Out.Write(([ordered]@{ ok = $false; error = $msg } | ConvertTo-Json -Compress))
  exit 1
}
'@

function Get-VmState {
  try {
    Import-Module Hyper-V -ErrorAction Stop
    return [string](Get-VM -Name $VmName -ErrorAction Stop).State
  } catch { return ('Error: ' + $_.Exception.Message) }
}

try {
  $vmState = Get-VmState
  if ($Action -eq 'status') {
    if ($vmState -ne 'Running') {
      Emit-Result ([ordered]@{ ok = $false; action = 'status'; vmState = $vmState; error = "VM '$VmName' is $vmState, not Running" }) 1
    }
    $guest = Invoke-GuestPowerShell $statusScript
    Emit-Result ([ordered]@{ ok = [bool]$guest.ok; action = 'status'; vmState = $vmState; guest = $guest }) $(if ($guest.ok) { 0 } else { 1 })
  }
  if ($vmState -ne 'Running') {
    Emit-Result ([ordered]@{ ok = $false; action = $Action; vmState = $vmState; error = "VM '$VmName' is $vmState, not Running" }) 1
  }

  if ($Action -eq 'set-resolution') {
    if ($Width -le 0 -or $Height -le 0) { Emit-Result ([ordered]@{ ok = $false; action = $Action; error = 'Width and Height must be positive' }) 1 }
    $guest = Invoke-GuestConsoleTask ($resolutionScript.Replace('@@WIDTH@@', [string]$Width).Replace('@@HEIGHT@@', [string]$Height))
    Emit-Result ([ordered]@{ ok = [bool]$guest.ok; action = $Action; requested = ([string]$Width + 'x' + [string]$Height); guest = $guest }) $(if ($guest.ok) { 0 } else { 1 })
  }

  if ($Action -eq 'set-timezone') {
    $target = $TimezoneId.Trim()
    if (-not $target -or $target -eq 'host' -or $target -eq '__host__') { $target = [string](Get-TimeZone).Id }
    $safe = $target -replace "'", "''"
    $guest = Invoke-GuestPowerShell ($timezoneScript.Replace('@@TZ@@', $safe))
    Emit-Result ([ordered]@{ ok = [bool]$guest.ok; action = $Action; requested = $target; guest = $guest }) $(if ($guest.ok) { 0 } else { 1 })
  }

  if ($Action -eq 'set-uac') {
    $guest = Invoke-GuestPowerShell ($uacScript.Replace('@@ENABLELUA@@', [string]$EnableLUA))
    Emit-Result ([ordered]@{ ok = [bool]$guest.ok; action = $Action; requestedEnableLua = [int]$EnableLUA; guest = $guest }) $(if ($guest.ok) { 0 } else { 1 })
  }

  Emit-Result ([ordered]@{ ok = $false; action = $Action; error = 'Unknown action' }) 1
} catch {
  $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
  Emit-Result ([ordered]@{ ok = $false; action = $Action; error = $msg }) 1
}
