#requires -Version 5.1
<#
Host<->guest shared folder using the existing SSH key (no SMB/credentials).

  sync-in   host SharedDir -> guest C:\cua-vm\shared (zip over scp)
  sync-out  guest C:\cua-vm\shared -> host SharedDir (zip over scp)
  status    host/guest directory existence and file counts

The settings page keeps this opt-in. Only the shared directory is touched.
Output: one JSON object on the last stdout line. Exit code 0 on success.
#>
[CmdletBinding()]
param(
  [ValidateSet('status', 'sync-in', 'sync-out')]
  [string]$Action = 'status',
  [Parameter(Mandatory = $true)]
  [string]$SharedDir,
  [string]$GuestDir = 'C:\cua-vm\shared',
  [string]$VmName = 'DSH-CUA-PoC',
  [string]$SshHost = '192.168.250.10',
  [int]$SshPort = 22,
  [string]$SshUser = 'cua',
  [string]$KeyFile = $(if ($env:DSH_HOME) { Join-Path $env:DSH_HOME 'cua-vm\ssh\id_ed25519' } else { Join-Path $env:APPDATA 'dsh-desktop\harness\cua-vm\ssh\id_ed25519' }),
  [string]$KnownHostsFile = $(if ($env:DSH_HOME) { Join-Path $env:DSH_HOME 'cua-vm\ssh\known_hosts' } else { Join-Path $env:APPDATA 'dsh-desktop\harness\cua-vm\ssh\known_hosts' }),
  [string]$SshExe = 'C:\Windows\System32\OpenSSH\ssh.exe',
  [string]$ScpExe = 'C:\Windows\System32\OpenSSH\scp.exe'
)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}

function Emit-Result([object]$Value, [int]$ExitCode) {
  [Console]::Out.Write(($Value | ConvertTo-Json -Depth 8 -Compress))
  exit $ExitCode
}

$sshCommon = @('-i', $KeyFile, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
  '-o', "UserKnownHostsFile=$KnownHostsFile", '-o', 'ConnectTimeout=8', '-o', 'LogLevel=ERROR', '-p', [string]$SshPort)
$scpCommon = @('-i', $KeyFile, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
  '-o', "UserKnownHostsFile=$KnownHostsFile", '-o', 'ConnectTimeout=8', '-o', 'LogLevel=ERROR', '-P', [string]$SshPort)

function Invoke-GuestPowerShell([string]$ScriptText) {
  try {
    $guestFile = 'C:\cua-vm\_cua-task-' + [Guid]::NewGuid().ToString('N') + '.ps1'
    $ScriptText | & $SshExe @sshCommon "$SshUser@$SshHost" ('cmd.exe /c "more > ' + $guestFile + '"') 2>&1 | Out-Null
    $raw = & $SshExe @sshCommon "$SshUser@$SshHost" ('powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $guestFile + '"') 2>&1 | Out-String
    $code = $LASTEXITCODE
    & $SshExe @sshCommon "$SshUser@$SshHost" ('cmd.exe /c "del "' + $guestFile + '""') 2>&1 | Out-Null
    $line = @($raw -split "`r?`n" | Where-Object { $_.Trim().StartsWith('{') }) | Select-Object -Last 1
    if (-not $line) { return [ordered]@{ ok = $false; error = ('No JSON from guest PowerShell (ssh exit ' + $code + ')') } }
    return ($line.Trim() | ConvertFrom-Json)
  } catch {
    return [ordered]@{ ok = $false; error = ('Guest SSH/PowerShell failed: ' + $_.Exception.Message) }
  }
}

function Invoke-Scp([string]$Source, [string]$Destination) {
  try {
    $raw = & $ScpExe @scpCommon -q $Source $Destination 2>&1 | Out-String
    return [ordered]@{ ok = ($LASTEXITCODE -eq 0); output = ($raw.Trim() -replace '\s+', ' ') }
  } catch {
    return [ordered]@{ ok = $false; output = $_.Exception.Message }
  }
}

function Get-FolderStats([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return @{ exists = $false; files = 0; bytes = 0 } }
  $files = @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue)
  return @{ exists = $true; files = $files.Count; bytes = [long](($files | Measure-Object -Property Length -Sum).Sum) }
}

function ConvertTo-GuestPath([string]$Path) {
  return ($Path -replace '\\', '/')
}

try {
  $hostStats = Get-FolderStats $SharedDir
  if (-not (Test-Path -LiteralPath $SharedDir)) { New-Item -ItemType Directory -Path $SharedDir -Force | Out-Null }

  $guestDirPs = $GuestDir -replace "'", "''"
  $guestInfoScript = @"
`$ErrorActionPreference='Stop'
try {
  if (-not (Test-Path -LiteralPath '$guestDirPs')) { New-Item -ItemType Directory -Path '$guestDirPs' -Force | Out-Null }
  `$files = @(Get-ChildItem -LiteralPath '$guestDirPs' -Recurse -File -Force -ErrorAction SilentlyContinue)
  [Console]::Out.Write(([ordered]@{ ok = `$true; exists = `$true; files = `$files.Count; bytes = [long]((`$files | Measure-Object -Property Length -Sum).Sum) } | ConvertTo-Json -Compress))
} catch {
  `$msg = (`$_.Exception.Message -replace '[^\x20-\x7E]', '?')
  [Console]::Out.Write(([ordered]@{ ok = `$false; error = `$msg } | ConvertTo-Json -Compress))
  exit 1
}
"@

  $vmState = 'Unknown'
  try { Import-Module Hyper-V -ErrorAction Stop; $vmState = [string](Get-VM -Name $VmName -ErrorAction Stop).State } catch { $vmState = ('Error: ' + $_.Exception.Message) }

  if ($Action -eq 'status') {
    $guest = [ordered]@{ ok = $false; checked = $false; reason = "VM state is $vmState" }
    if ($vmState -eq 'Running') {
      $g = Invoke-GuestPowerShell $guestInfoScript
      $guest = [ordered]@{ ok = [bool]$g.ok; checked = $true; exists = [bool]$g.exists; files = [int]$g.files; bytes = [long]$g.bytes }
      if (-not $g.ok) { $guest.error = $g.error }
    }
    $files = @(Get-ChildItem -LiteralPath $SharedDir -Recurse -File -Force -ErrorAction SilentlyContinue)
    Emit-Result ([ordered]@{ ok = $true; action = 'status'; vmState = $vmState; hostDir = $SharedDir; guestDir = $GuestDir; host = @{ exists = $true; files = $files.Count; bytes = [long](($files | Measure-Object -Property Length -Sum).Sum) }; guest = $guest }) 0
  }

  if ($vmState -ne 'Running') {
    Emit-Result ([ordered]@{ ok = $false; action = $Action; error = "VM '$VmName' is $vmState, not Running; start the VM before syncing shared files." }) 1
  }

  $tempDir = Join-Path $env:TEMP ('cua-vm-shared-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
  try {
    $guestDirEnc = ConvertTo-GuestPath $GuestDir
    if ($Action -eq 'sync-in') {
      $prep = Invoke-GuestPowerShell $guestInfoScript
      if (-not $prep.ok) { Emit-Result ([ordered]@{ ok = $false; action = 'sync-in'; error = ('ensure guest folder failed: ' + $prep.error) }) 1 }
      $hostFiles = @(Get-ChildItem -LiteralPath $SharedDir -Recurse -File -Force -ErrorAction SilentlyContinue)
      if ($hostFiles.Count -gt 0) {
        $zip = Join-Path $tempDir 'shared-in.zip'
        Compress-Archive -Path (Join-Path $SharedDir '*') -DestinationPath $zip -Force -ErrorAction Stop
        $guestZip = ConvertTo-GuestPath (Join-Path $GuestDir 'cua-vm-shared-in.zip')
        $up = Invoke-Scp $zip "${SshUser}@${SshHost}:$guestZip"
        if (-not $up.ok) { Emit-Result ([ordered]@{ ok = $false; action = 'sync-in'; error = ('scp upload failed: ' + $up.output) }) 1 }
        $extract = @"
`$ErrorActionPreference='Stop'
try {
  Expand-Archive -LiteralPath '$guestDirPs\cua-vm-shared-in.zip' -DestinationPath '$guestDirPs' -Force -ErrorAction Stop
  Remove-Item -LiteralPath '$guestDirPs\cua-vm-shared-in.zip' -Force -ErrorAction SilentlyContinue
  [Console]::Out.Write(([ordered]@{ ok = `$true } | ConvertTo-Json -Compress))
} catch {
  `$msg = (`$_.Exception.Message -replace '[^\x20-\x7E]', '?')
  [Console]::Out.Write(([ordered]@{ ok = `$false; error = `$msg } | ConvertTo-Json -Compress))
  exit 1
}
"@
        $done = Invoke-GuestPowerShell $extract
        if (-not $done.ok) { Emit-Result ([ordered]@{ ok = $false; action = 'sync-in'; error = ('guest extract failed: ' + $done.error) }) 1 }
      }
      Emit-Result ([ordered]@{ ok = $true; action = 'sync-in'; hostDir = $SharedDir; guestDir = $GuestDir; copiedFiles = $hostFiles.Count; bytes = [long](($hostFiles | Measure-Object -Property Length -Sum).Sum) }) 0
    }

    if ($Action -eq 'sync-out') {
      $prep = Invoke-GuestPowerShell $guestInfoScript
      if (-not $prep.ok) { Emit-Result ([ordered]@{ ok = $false; action = 'sync-out'; error = ('ensure guest folder failed: ' + $prep.error) }) 1 }
      $guestCount = [int]$prep.files
      if ($guestCount -gt 0) {
        $pack = @"
`$ErrorActionPreference='Stop'
try {
  `$zip = '$guestDirPs\cua-vm-shared-out.zip'
  Remove-Item -LiteralPath `$zip -Force -ErrorAction SilentlyContinue
  Compress-Archive -Path '$guestDirPs\*' -DestinationPath `$zip -Force -ErrorAction Stop
  [Console]::Out.Write(([ordered]@{ ok = `$true; zip = `$zip } | ConvertTo-Json -Compress))
} catch {
  `$msg = (`$_.Exception.Message -replace '[^\x20-\x7E]', '?')
  [Console]::Out.Write(([ordered]@{ ok = `$false; error = `$msg } | ConvertTo-Json -Compress))
  exit 1
}
"@
        $packed = Invoke-GuestPowerShell $pack
        if (-not $packed.ok) { Emit-Result ([ordered]@{ ok = $false; action = 'sync-out'; error = ('guest pack failed: ' + $packed.error) }) 1 }
        $zip = Join-Path $tempDir 'shared-out.zip'
        $guestZip = ConvertTo-GuestPath (Join-Path $GuestDir 'cua-vm-shared-out.zip')
        $down = Invoke-Scp "${SshUser}@${SshHost}:$guestZip" $zip
        if (-not $down.ok) { Emit-Result ([ordered]@{ ok = $false; action = 'sync-out'; error = ('scp download failed: ' + $down.output) }) 1 }
        Expand-Archive -LiteralPath $zip -DestinationPath $SharedDir -Force -ErrorAction Stop
        $cleanup = @"
try { Remove-Item -LiteralPath '$guestDirPs\cua-vm-shared-out.zip' -Force -ErrorAction SilentlyContinue } catch {}
[Console]::Out.Write(([ordered]@{ ok = `$true } | ConvertTo-Json -Compress))
"@
        Invoke-GuestPowerShell $cleanup | Out-Null
      }
      $hostAfter = @(Get-ChildItem -LiteralPath $SharedDir -Recurse -File -Force -ErrorAction SilentlyContinue)
      Emit-Result ([ordered]@{ ok = $true; action = 'sync-out'; hostDir = $SharedDir; guestDir = $GuestDir; copiedFiles = $guestCount; hostFiles = $hostAfter.Count; bytes = [long](($hostAfter | Measure-Object -Property Length -Sum).Sum) }) 0
    }
  } finally {
    Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  Emit-Result ([ordered]@{ ok = $false; action = $Action; error = 'Unknown action' }) 1
} catch {
  $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
  Emit-Result ([ordered]@{ ok = $false; action = $Action; error = $msg }) 1
}
