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
  [string]$SshExe = 'C:\Windows\System32\OpenSSH\ssh.exe'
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
Add-Check 'host.os' ($build -ge 22000) ("Windows build " + $build) 'error'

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

if ($vmState -eq 'Running') {
  # 3. SSH material and guest agent reachability
  Add-Check 'ssh.executable' (Test-Path -LiteralPath $SshExe) $SshExe
  Add-Check 'ssh.privateKey' (Test-Path -LiteralPath $KeyFile) $KeyFile
  Add-Check 'ssh.knownHosts' (Test-Path -LiteralPath $KnownHostsFile) $KnownHostsFile
  if ((Test-Path -LiteralPath $SshExe) -and (Test-Path -LiteralPath $KeyFile) -and (Test-Path -LiteralPath $KnownHostsFile)) {
    $remote = '"C:\cua-vm\node.exe" "C:\cua-vm\bridge.mjs" --ping'
    $sshArgs = @('-i', $KeyFile, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
      '-o', "UserKnownHostsFile=$KnownHostsFile", '-o', 'ConnectTimeout=6', '-o', 'LogLevel=ERROR',
      '-p', [string]$SshPort, "$SshUser@$SshHost", $remote)
    try {
      $out = & $SshExe @sshArgs 2>&1 | Out-String
      $ok = ($LASTEXITCODE -eq 0) -and ($out -match '"pong"')
      Add-Check 'guest.agent' $ok ("bridge --ping -> " + (($out.Trim() -replace '\s+', ' ').Substring(0, [Math]::Min(280, ($out.Trim() -replace '\s+', ' ').Length))))
    } catch {
      Add-Check 'guest.agent' $false $_.Exception.Message
    }
  }
} elseif ($vmState -eq 'Off' -or $vmState -eq 'Saved' -or $vmState -eq 'Paused') {
  $warnings += "VM is currently $vmState. This is allowed: the plugin auto-starts it on the first CUA call. Re-run the doctor after starting it if you want a live guest-agent check."
} elseif ($null -ne $vmState) {
  $warnings += "VM state is $vmState; expected Running, Off, Saved or Paused."
}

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
