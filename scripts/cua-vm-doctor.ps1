#requires -Version 5.1
<#
Read-only readiness check for the DSH CUA VM plugin.

Exit codes:
  0  configured and ready enough for the plugin gate (VM Off is allowed; it will auto-start on first CUA call)
  2  something is missing or unhealthy; the printed JSON lists errors and suggested next steps
#>
[CmdletBinding()]
param(
  [string]$VmName = 'DSH-CUA-PoC',
  [string]$SshHost = '192.168.250.10',
  [int]$SshPort = 22,
  [string]$SshUser = 'cua',
  [string]$KeyFile = $(if ($env:DSH_HOME) { Join-Path $env:DSH_HOME 'cua-vm\ssh\id_ed25519' } else { Join-Path $env:APPDATA 'dsh-desktop\harness\cua-vm\ssh\id_ed25519' }),
  [string]$KnownHostsFile = $(if ($env:DSH_HOME) { Join-Path $env:DSH_HOME 'cua-vm\ssh\known_hosts' } else { Join-Path $env:APPDATA 'dsh-desktop\harness\cua-vm\ssh\known_hosts' }),
  [string]$SshExe = 'C:\Windows\System32\OpenSSH\ssh.exe',
  # When the settings-page internet switch is on, network checks become required.
  [switch]$Internet,
  [string]$GuestResolution = '',
  [switch]$ExpectUacOff
)

$ErrorActionPreference = 'Continue'
$checks = @()
$errors = @()
$warnings = @()

function Add-Check {
  param([string]$Name, [bool]$Ok, [string]$Detail, [string]$Severity = 'error')
  $script:checks += [pscustomobject]@{ name = $Name; ok = $Ok; detail = $Detail }
  if (-not $Ok) {
    if ($Severity -eq 'warn') { $script:warnings += "$Name`: $Detail" }
    else { $script:errors += "$Name`: $Detail" }
  }
}

# 1. Host basics
$isWindows = $true
try { $os = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop; $build = [int]$os.BuildNumber } catch { $build = 0 }
if ($build -ge 22000) {
  Add-Check 'host.os' $true ("Windows build " + $build) 'error'
} elseif ($build -ge 19041) {
  Add-Check 'host.os' $true ("Windows 10 build " + $build + " (best-effort host; DSH Desktop officially targets Windows 11 x64)") 'error'
  $warnings += "Host is Windows 10 build $build. The VM plugin host path uses only Hyper-V/OpenSSH/PowerShell/Win32 and is not tested on Windows 10; DSH Desktop officially supports Windows 11 x64."
} else {
  Add-Check 'host.os' $false ("Windows build " + $build + " (requires Windows 10 build 19041+ / Windows 11)") 'error'
}

$isAdmin = $false
try {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  $isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
} catch {}
Add-Check 'host.admin' $isAdmin 'DSH host must run elevated to use Hyper-V and the VM lifecycle' 'error'

# 2. Hyper-V and VM
$vm = $null
$vmState = $null
try {
  Import-Module Hyper-V -ErrorAction Stop
  $vm = Get-VM -Name $VmName -ErrorAction Stop
  $vmState = [string]$vm.State
  Add-Check 'hyperv.vm' $true ("$VmName is $vmState")
} catch {
  $msg = $_.Exception.Message
  Add-Check 'hyperv.vm' $false ("VM '$VmName' not found or Hyper-V unavailable: " + $msg)
}

$networkStatus = $null
$networkError = $null
if ($Internet) {
  $networkScript = Join-Path $PSScriptRoot 'cua-vm-network.ps1'
  if (Test-Path -LiteralPath $networkScript) {
    try {
      $netOut = & 'powershell.exe' -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $networkScript -Action status -VmName $VmName -SshHost $SshHost -SshPort $SshPort -SshUser $SshUser -KeyFile $KeyFile -KnownHostsFile $KnownHostsFile -SshExe $SshExe 2>&1 | Out-String
      $netLine = @($netOut -split "`r?`n" | Where-Object { $_.Trim().StartsWith('{') }) | Select-Object -Last 1
      if ($netLine) { $networkStatus = $netLine.Trim() | ConvertFrom-Json } else { $networkError = ($netOut.Trim() -replace '\s+', ' ') }
    } catch { $networkError = $_.Exception.Message }
  } else { $networkError = "network helper not found: $networkScript" }
}

$guestSettingsStatus = $null
$guestSettingsError = $null
if (($GuestResolution -or $ExpectUacOff) -and $vmState -eq 'Running') {
  $guestSettingsScript = Join-Path $PSScriptRoot 'cua-vm-guest-settings.ps1'
  if (Test-Path -LiteralPath $guestSettingsScript) {
    try {
      $gsOut = & 'powershell.exe' -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $guestSettingsScript -Action status -VmName $VmName -SshHost $SshHost -SshPort $SshPort -SshUser $SshUser -KeyFile $KeyFile -KnownHostsFile $KnownHostsFile -SshExe $SshExe 2>&1 | Out-String
      $gsLine = @($gsOut -split "`r?`n" | Where-Object { $_.Trim().StartsWith('{') }) | Select-Object -Last 1
      if ($gsLine) { $guestSettingsStatus = $gsLine.Trim() | ConvertFrom-Json } else { $guestSettingsError = ($gsOut.Trim() -replace '\s+', ' ') }
    } catch { $guestSettingsError = $_.Exception.Message }
  } else { $guestSettingsError = "guest settings helper not found: $guestSettingsScript" }
}

if ($vmState -eq 'Running') {
  # 3. SSH material and guest agent reachability
  Add-Check 'ssh.executable' (Test-Path -LiteralPath $SshExe) $SshExe
  Add-Check 'ssh.privateKey' (Test-Path -LiteralPath $KeyFile) $KeyFile
  Add-Check 'ssh.knownHosts' (Test-Path -LiteralPath $KnownHostsFile) $KnownHostsFile
  if ((Test-Path -LiteralPath $SshExe) -and (Test-Path -LiteralPath $KeyFile) -and (Test-Path -LiteralPath $KnownHostsFile)) {
    $remote = '"C:\cua-vm\node.exe" "C:\cua-vm\bridge.mjs" --ping'
    $sshArgs = @('-i', $KeyFile, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
      '-o', "UserKnownHostsFile=$KnownHostsFile", '-o', 'ConnectTimeout=6', '-o', 'LogLevel=ERROR',
      '-p', [string]$SshPort, "$SshUser@$SshHost")
    try {
      $out = & $SshExe @sshArgs $remote 2>&1 | Out-String
      $ok = ($LASTEXITCODE -eq 0) -and ($out -match '"pong"')
      Add-Check 'guest.agent' $ok ("bridge --ping -> " + (($out.Trim() -replace '\s+', ' ').Substring(0, [Math]::Min(280, ($out.Trim() -replace '\s+', ' ').Length))))
    } catch {
      Add-Check 'guest.agent' $false $_.Exception.Message
    }
    try {
      $buildEnc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes('[Console]::Out.Write([Environment]::OSVersion.Version.Build)'))
      $buildOut = & $SshExe @sshArgs "powershell.exe -NoProfile -NonInteractive -EncodedCommand $buildEnc" 2>&1 | Out-String
      $match = [regex]::Match($buildOut, '\d{5}')
      $guestBuild = if ($match.Success) { [int]$match.Value } else { 0 }
      Add-Check 'guest.windowsBuild' ($guestBuild -ge 19041) ("Windows build " + $(if ($guestBuild -gt 0) { $guestBuild } else { 'unknown' }) + " (requires Windows 10 build 19041+ / Windows 11, x64)") 'error'
    } catch {
      Add-Check 'guest.windowsBuild' $false $_.Exception.Message 'error'
    }
    try {
      $regScript = 'try { $v=(Get-ItemProperty -Path "HKLM:\Software\Microsoft\Virtual Machine\Guest" -Name DisableEnhancedSessionConsoleConnection -ErrorAction Stop).DisableEnhancedSessionConsoleConnection; [Console]::Out.Write("basic=" + $v) } catch { [Console]::Out.Write("basic=missing") }'
      $regEnc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($regScript))
      $regOut = & $SshExe @sshArgs "powershell.exe -NoProfile -NonInteractive -EncodedCommand $regEnc" 2>&1 | Out-String
      $basicOk = $regOut -match 'basic=1\b'
      Add-Check 'guest.basicSession' $basicOk 'DisableEnhancedSessionConsoleConnection=1 (only needed for the optional visible VM window; writing it requires guest admin and a guest reboot)' 'warn'
    } catch {
      Add-Check 'guest.basicSession' $false $_.Exception.Message 'warn'
    }
  }
  if ($Internet) {
    if ($null -ne $networkStatus) {
      $nat = $networkStatus.nat
      Add-Check 'host.networkNat' ($nat.ok -eq $true) ("WinNAT " + [string]$nat.name + " -> " + $(if ($nat.present) { [string]$nat.prefix } else { [string]$nat.error })) 'error'
      $g = $networkStatus.guest
      Add-Check 'guest.defaultGateway' ($g.gatewayOk -eq $true) ("default gateway -> " + $(if ($g.gateway) { [string]$g.gateway } else { 'missing (expects 192.168.250.1)' })) 'error'
      Add-Check 'guest.dns' ($g.dnsOk -eq $true) ("DNS -> " + $(if ($g.dns) { @($g.dns) -join ', ' } else { 'missing' })) 'error'
      $inet = $g.internet
      $inetDetail = if ($inet -and $inet.ok -eq $true) { "HTTPS " + [string]$inet.status + " -> " + [string]$networkStatus.testUrl } elseif ($inet -and $inet.error) { "HTTPS " + [string]$inet.error } else { 'internet test not available' }
      Add-Check 'guest.internet' ($inet -and $inet.ok -eq $true) $inetDetail 'error'
    } else {
      Add-Check 'host.networkNat' $false ('network status helper failed: ' + [string]$networkError) 'error'
      Add-Check 'guest.internet' $false ('network status helper failed: ' + [string]$networkError) 'error'
    }
  }
  if ($GuestResolution -or $ExpectUacOff) {
    if ($null -ne $guestSettingsStatus -and $guestSettingsStatus.ok -eq $true) {
      $gg = $guestSettingsStatus.guest
      if ($GuestResolution) {
        $actualRes = ([string]$gg.width + 'x' + [string]$gg.height)
        Add-Check 'guest.resolution' ($actualRes -eq $GuestResolution) ("current " + $actualRes + " (expected " + $GuestResolution + ")") 'error'
      }
      if ($ExpectUacOff) {
        Add-Check 'guest.uac' ([int]$gg.enableLua -eq 0) ("EnableLUA=" + [string]$gg.enableLua + " (0 = UAC off; a guest reboot is required after changing it)") 'error'
      }
    } else {
      if ($GuestResolution) { Add-Check 'guest.resolution' $false ('guest settings helper failed: ' + [string]$guestSettingsError) 'error' }
      if ($ExpectUacOff) { Add-Check 'guest.uac' $false ('guest settings helper failed: ' + [string]$guestSettingsError) 'error' }
    }
  }
} elseif ($vmState -eq 'Off' -or $vmState -eq 'Saved' -or $vmState -eq 'Paused') {
  $warnings += "VM is currently $vmState. This is allowed: the plugin auto-starts it on the first CUA call. Re-run the doctor after starting it if you want a live guest-agent check."
  if ($Internet) {
    if ($null -ne $networkStatus) {
      $nat = $networkStatus.nat
      Add-Check 'host.networkNat' ($nat.ok -eq $true) ("WinNAT " + [string]$nat.name + " -> " + $(if ($nat.present) { [string]$nat.prefix } else { [string]$nat.error })) 'error'
      $warnings += "VM is $vmState; guest gateway/DNS/internet access was not verified. Start the VM and re-run doctor (or toggle the internet switch after the VM starts)."
    } else {
      Add-Check 'host.networkNat' $false ('network status helper failed: ' + [string]$networkError) 'error'
    }
  }
  if ($GuestResolution -or $ExpectUacOff) {
    $warnings += "VM is $vmState; guest resolution/UAC settings were not verified. Start the VM and re-run doctor."
  }
} elseif ($null -ne $vmState) {
  $warnings += "VM state is $vmState; expected Running, Off, Saved or Paused."
}

# Resource guidance is non-blocking: insufficient resources slow CUA but are
# not a configuration error.
try {
  Import-Module Hyper-V -ErrorAction SilentlyContinue
  $vmInfo = Get-VM -Name $VmName -ErrorAction SilentlyContinue
  if ($null -ne $vmInfo) {
    $cpu = [int]$vmInfo.ProcessorCount
    $memStartGb = [math]::Round([double]$vmInfo.MemoryStartup / 1GB, 1)
    $memMaxGb = [math]::Round([double]$vmInfo.MemoryMaximum / 1GB, 1)
    $detail = "$cpu vCPU, memory start $memStartGb GB" + $(if ($vmInfo.DynamicMemoryEnabled) { " / max $memMaxGb GB dynamic" } else { '' })
    $resourceOk = ($cpu -ge 4) -and ($memStartGb -ge 4)
    $vhd = $null
    try {
      $hd = Get-VMHardDiskDrive -VMName $VmName -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($hd -and $hd.Path) { $vhd = Get-VHD -Path $hd.Path -ErrorAction SilentlyContinue }
      if ($vhd) { $detail += ", VHDX " + [math]::Round([double]$vhd.Size / 1GB, 0) + " GB max" }
    } catch {}
    $freeGb = $null
    if ($vmState -eq 'Running' -and (Test-Path -LiteralPath $SshExe) -and (Test-Path -LiteralPath $KeyFile) -and (Test-Path -LiteralPath $KnownHostsFile)) {
      try {
        $diskEnc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes("[Console]::Out.Write([math]::Round((Get-PSDrive C).Free/1GB,1))"))
        $diskOut = & $SshExe -i $KeyFile -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KnownHostsFile" -o ConnectTimeout=6 -o LogLevel=ERROR -p ([string]$SshPort) "$SshUser@$SshHost" "powershell.exe -NoProfile -NonInteractive -EncodedCommand $diskEnc" 2>&1 | Out-String
        $diskMatch = [regex]::Match($diskOut, '(\d+(?:\.\d+)?)\s*$')
        if ($diskMatch.Success) { $freeGb = [double]$diskMatch.Groups[1].Value }
      } catch {}
    }
    if ($null -ne $freeGb) { $detail += ", guest C: free $freeGb GB" }
    if ($cpu -lt 4) { $warnings += "VM resources: only $cpu vCPU; 4+ recommended for desktop/web workloads." }
    if ($memStartGb -lt 4) { $warnings += "VM resources: startup memory $memStartGb GB; 4 GB+ recommended." }
    if ($null -ne $freeGb -and $freeGb -lt 10) { $warnings += "VM resources: guest C: free space is $freeGb GB; 10 GB+ recommended."; $resourceOk = $false }
    Add-Check 'vm.resources' $resourceOk $detail 'warn'
  }
} catch {}

$result = [pscustomobject]@{
  ok = ($errors.Count -eq 0)
  vmName = $VmName
  vmState = $vmState
  ssh = [pscustomobject]@{ host = $SshHost; port = $SshPort; user = $SshUser; keyFile = $KeyFile; knownHostsFile = $KnownHostsFile }
  checks = $checks
  errors = $errors
  warnings = $warnings
  nextStep = $(if ($errors.Count -eq 0) { 'ready' } elseif ($vmState -eq $null) { 'configure-hyperv-and-vm' } else { 'repair-guest-or-ssh' })
}

Write-Output '=== DSH CUA VM doctor ==='
foreach ($c in $checks) { Write-Output (('[' + $(if ($c.ok) { 'OK' } else { 'FAIL' }) + '] ') + $c.name + ' - ' + $c.detail) }
foreach ($w in $warnings) { Write-Output ('[WARN] ' + $w) }
foreach ($e in $errors) { Write-Output ('[ERROR] ' + $e) }
Write-Output '---RESULT_JSON---'
Write-Output ($result | ConvertTo-Json -Depth 6)
if ($errors.Count -gt 0) { exit 2 } else { exit 0 }
