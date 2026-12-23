#requires -Version 5.1
<#
Manage optional VM internet access for the CUA VM.

Actions:
  enable   Create/reuse host WinNAT DSH-CUA-NAT for 192.168.250.0/24, set the
           guest default gateway and DNS, and verify HTTPS internet access.
  disable  Remove the host NAT and clear the guest default gateway and DNS.
  status   Read-only check of NAT, guest gateway/DNS and internet access.

The settings page calls this script immediately when its internet switch is
toggled. `setup` sessions may call it again idempotently to verify/repair.
Output: one JSON object on the last stdout line. Exit code 0 on success.
#>
[CmdletBinding()]
param(
  [ValidateSet('enable', 'disable', 'status')]
  [string]$Action = 'status',
  [string]$VmName = 'DSH-CUA-PoC',
  [string]$SshHost = '192.168.250.10',
  [int]$SshPort = 22,
  [string]$SshUser = 'cua',
  [string]$KeyFile = $(if ($env:DSH_HOME) { Join-Path $env:DSH_HOME 'cua-vm\ssh\id_ed25519' } else { Join-Path $env:APPDATA 'dsh-desktop\harness\cua-vm\ssh\id_ed25519' }),
  [string]$KnownHostsFile = $(if ($env:DSH_HOME) { Join-Path $env:DSH_HOME 'cua-vm\ssh\known_hosts' } else { Join-Path $env:APPDATA 'dsh-desktop\harness\cua-vm\ssh\known_hosts' }),
  [string]$SshExe = 'C:\Windows\System32\OpenSSH\ssh.exe',
  [string]$NatName = 'DSH-CUA-NAT',
  [string]$Prefix = '192.168.250.0/24',
  [string]$Gateway = '192.168.250.1',
  [string]$GuestIp = '192.168.250.10',
  [string]$Dns = '223.5.5.5,1.1.1.1',
  [string]$TestUrl = 'https://www.baidu.com/',
  [ValidateSet('direct', 'host', 'custom')]
  [string]$ProxyMode = 'direct',
  [string]$ProxyHost = '',
  [int]$ProxyPort = 0,
  [int]$ProxyRelayPort = 47800
)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
$dnsList = @($Dns -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($dnsList.Count -eq 0) { $dnsList = @('223.5.5.5', '1.1.1.1') }

function Emit-Result([object]$Value, [int]$ExitCode) {
  [Console]::Out.Write(($Value | ConvertTo-Json -Depth 8 -Compress))
  exit $ExitCode
}

function Get-AdminState {
  try {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch { return $false }
}

function Get-NatInfo {
  $available = $null -ne (Get-Command Get-NetNat -ErrorAction SilentlyContinue)
  if (-not $available) {
    return [ordered]@{ available = $false; ok = $false; present = $false; name = $NatName; prefix = $Prefix; error = 'NetNat module is unavailable' }
  }
  try {
    $all = @(Get-NetNat -ErrorAction Stop)
    $nat = @($all | Where-Object { $_.Name -eq $NatName }) | Select-Object -First 1
    if ($null -eq $nat) {
      return [ordered]@{ available = $true; ok = $false; present = $false; name = $NatName; prefix = $Prefix; error = 'NAT not configured' }
    }
    $actualPrefix = [string]$nat.InternalIPInterfaceAddressPrefix
    return [ordered]@{
      available = $true
      ok = ($actualPrefix -eq $Prefix)
      present = $true
      name = $NatName
      prefix = $actualPrefix
      active = [bool]$nat.Active
      error = $(if ($actualPrefix -eq $Prefix) { $null } else { "NAT $NatName uses prefix $actualPrefix, expected $Prefix" })
    }
  } catch {
    return [ordered]@{ available = $true; ok = $false; present = $false; name = $NatName; prefix = $Prefix; error = ('Unable to query NetNat: ' + $_.Exception.Message) }
  }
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
    $parsed = $line.Trim() | ConvertFrom-Json
    return $parsed
  } catch {
    return [ordered]@{ ok = $false; error = ('Guest SSH/PowerShell failed: ' + $_.Exception.Message) }
  }
}

function Get-HostProxyTarget {
  $settings = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
  if ($null -eq $settings -or [int]$settings.ProxyEnable -ne 1 -or -not $settings.ProxyServer) { return $null }
  $entries = @([string]$settings.ProxyServer -split ';' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  if ($entries.Count -eq 0) { return $null }
  $pick = @($entries | Where-Object { $_ -match '^(https?=)' } | Select-Object -First 1)[0]
  if (-not $pick) { $pick = $entries[0] }
  $value = if ($pick -match '=') { ($pick -split '=', 2)[1] } else { $pick }
  $value = $value -replace '^[a-zA-Z]+://', ''
  if ($value -match '^\[([^\]]+)\]:(\d+)$') { return @{ host = $Matches[1]; port = [int]$Matches[2] } }
  if ($value -match '^([^:]+):(\d+)$') { return @{ host = $Matches[1]; port = [int]$Matches[2] } }
  if ($value -match '^([^:]+)$') { return @{ host = $Matches[1]; port = 80 } }
  return $null
}

function Resolve-ProxyPlan {
  if ($ProxyMode -eq 'direct') { return @{ ok = $true; guestProxy = ''; relay = $false; mode = 'direct' } }
  if ($ProxyMode -eq 'custom') {
    if (-not $ProxyHost.Trim() -or $ProxyPort -lt 1 -or $ProxyPort -gt 65535) {
      return @{ ok = $false; error = '自定义代理需要填写代理主机与 1-65535 端口' }
    }
    return @{ ok = $true; guestProxy = ($ProxyHost.Trim() + ':' + [string]$ProxyPort); relay = $false; mode = 'custom'; host = $ProxyHost.Trim(); port = $ProxyPort }
  }
  $hostProxy = Get-HostProxyTarget
  if ($null -eq $hostProxy) {
    return @{ ok = $false; error = '无法读取 host 系统代理（WinINET ProxyEnable/ProxyServer 未启用或格式不支持）' }
  }
  if ($hostProxy.host -in @('127.0.0.1', 'localhost', '::1')) {
    return @{ ok = $true; guestProxy = ($Gateway + ':' + [string]$ProxyRelayPort); relay = $true; mode = 'host'; host = $hostProxy.host; port = $hostProxy.port }
  }
  return @{ ok = $true; guestProxy = ($hostProxy.host + ':' + [string]$hostProxy.port); relay = $false; mode = 'host'; host = $hostProxy.host; port = $hostProxy.port }
}

function Set-ProxyRelay([string]$connectHost, [int]$connectPort) {
  try {
    & netsh.exe interface portproxy delete v4tov4 listenaddress=$Gateway listenport=$ProxyRelayPort 2>$null | Out-Null
    $out = & netsh.exe interface portproxy add v4tov4 listenaddress=$Gateway listenport=$ProxyRelayPort connectaddress=$connectHost connectport=$connectPort 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { return @{ ok = $false; error = ('netsh portproxy add failed: ' + ($out.Trim() -replace '\s+', ' ')) } }
    Remove-NetFirewallRule -DisplayName 'DSH-CUA-VM-Proxy' -ErrorAction SilentlyContinue
    New-NetFirewallRule -DisplayName 'DSH-CUA-VM-Proxy' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $ProxyRelayPort -RemoteAddress $GuestIp -ErrorAction Stop | Out-Null
    return @{ ok = $true }
  } catch {
    return @{ ok = $false; error = ('proxy relay setup failed: ' + $_.Exception.Message) }
  }
}

function Remove-ProxyRelay {
  try { & netsh.exe interface portproxy delete v4tov4 listenaddress=$Gateway listenport=$ProxyRelayPort 2>$null | Out-Null } catch {}
  try { Remove-NetFirewallRule -DisplayName 'DSH-CUA-VM-Proxy' -ErrorAction SilentlyContinue | Out-Null } catch {}
}

$guestEnableTemplate = @'
$ErrorActionPreference = 'Stop'
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $gateway = '@@GATEWAY@@'
  $guestIp = '@@GUESTIP@@'
  $dns = @(@@DNSARRAY@@)
  $addr = Get-NetIPAddress -AddressFamily IPv4 -IPAddress $guestIp -ErrorAction Stop | Select-Object -First 1
  $idx = [int]$addr.InterfaceIndex
  $routes = @(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue)
  foreach ($r in $routes) {
    if ($r.NextHop -ne $gateway) { try { Remove-NetRoute -InputObject $r -Confirm:$false -ErrorAction SilentlyContinue } catch {} }
  }
  $have = @($routes | Where-Object { $_.NextHop -eq $gateway -and $_.InterfaceIndex -eq $idx })
  if ($have.Count -eq 0) {
    $routeOut = & route.exe -p add 0.0.0.0 mask 0.0.0.0 $gateway metric 1 if $idx 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw ('route.exe -p add failed: ' + ($routeOut.Trim() -replace '\s+', ' ')) }
  }
  Set-DnsClientServerAddress -InterfaceIndex $idx -ServerAddresses $dns -ErrorAction Stop
  $inet = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
  $proxy = '@@PROXY@@'
  if ($proxy) {
    Set-ItemProperty -Path $inet -Name ProxyEnable -Value 1 -Type DWord -ErrorAction Stop
    Set-ItemProperty -Path $inet -Name ProxyServer -Value $proxy -Type String -ErrorAction Stop
    Set-ItemProperty -Path $inet -Name ProxyOverride -Value '<local>;192.168.250.*' -Type String -ErrorAction Stop
  } else {
    Set-ItemProperty -Path $inet -Name ProxyEnable -Value 0 -Type DWord -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $inet -Name ProxyServer -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $inet -Name ProxyOverride -ErrorAction SilentlyContinue
  }
  $gw = @(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -InterfaceIndex $idx -ErrorAction SilentlyContinue | Where-Object { $_.NextHop -eq $gateway }) | Select-Object -First 1
  $dnsNow = @((Get-DnsClientServerAddress -InterfaceIndex $idx -AddressFamily IPv4 -ErrorAction SilentlyContinue).ServerAddresses)
  $http = [ordered]@{ tested = $false; ok = $false; status = $null; error = $null }
  try {
    $resp = Invoke-WebRequest -Uri '@@TESTURL@@' -UseBasicParsing -TimeoutSec 10 -MaximumRedirection 3 -ErrorAction Stop
    $http.tested = $true
    $http.status = [int]$resp.StatusCode
    $http.ok = ($http.status -ge 200 -and $http.status -lt 400)
  } catch {
    $http.tested = $true
    $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
    $http.error = $msg.Substring(0, [Math]::Min(180, $msg.Length))
  }
  $gwOk = ($null -ne $gw)
  $dnsOk = ($dnsNow.Count -gt 0)
  $ok = $gwOk -and $dnsOk -and $http.ok
  [Console]::Out.Write(([ordered]@{
    ok = $ok; interfaceIndex = $idx; gatewayOk = $gwOk; gateway = $(if ($gw) { [string]$gw.NextHop } else { $null });
    dnsOk = $dnsOk; dns = $dnsNow; proxy = $proxy; internet = $http
  } | ConvertTo-Json -Depth 5 -Compress))
  if (-not $ok) { exit 1 }
} catch {
  $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
  [Console]::Out.Write(([ordered]@{ ok = $false; error = $msg } | ConvertTo-Json -Compress))
  exit 1
}
'@

$guestDisableTemplate = @'
$ErrorActionPreference = 'Stop'
try {
  $gateway = '@@GATEWAY@@'
  $guestIp = '@@GUESTIP@@'
  $addr = Get-NetIPAddress -AddressFamily IPv4 -IPAddress $guestIp -ErrorAction Stop | Select-Object -First 1
  $idx = [int]$addr.InterfaceIndex
  $routes = @(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue)
  foreach ($r in $routes) {
    if ($r.InterfaceIndex -eq $idx -and $r.NextHop -eq $gateway) {
      try { & route.exe -p delete 0.0.0.0 mask 0.0.0.0 $gateway if $idx 2>&1 | Out-Null } catch {}
      try { Remove-NetRoute -InputObject $r -Confirm:$false -ErrorAction SilentlyContinue } catch {}
    }
  }
  try { & route.exe -p delete 0.0.0.0 mask 0.0.0.0 $gateway if $idx 2>&1 | Out-Null } catch {}
  Set-DnsClientServerAddress -InterfaceIndex $idx -ResetServerAddresses -ErrorAction Stop
  $inet = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
  Set-ItemProperty -Path $inet -Name ProxyEnable -Value 0 -Type DWord -ErrorAction SilentlyContinue
  Remove-ItemProperty -Path $inet -Name ProxyServer -ErrorAction SilentlyContinue
  Remove-ItemProperty -Path $inet -Name ProxyOverride -ErrorAction SilentlyContinue
  $gw = @(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -InterfaceIndex $idx -ErrorAction SilentlyContinue | Where-Object { $_.NextHop -eq $gateway })
  $dnsNow = @((Get-DnsClientServerAddress -InterfaceIndex $idx -AddressFamily IPv4 -ErrorAction SilentlyContinue).ServerAddresses)
  $ok = ($gw.Count -eq 0) -and ($dnsNow.Count -eq 0)
  [Console]::Out.Write(([ordered]@{ ok = $ok; interfaceIndex = $idx; gatewayOk = ($gw.Count -eq 0); dnsOk = ($dnsNow.Count -eq 0); dns = $dnsNow } | ConvertTo-Json -Depth 4 -Compress))
  if (-not $ok) { exit 1 }
} catch {
  $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
  [Console]::Out.Write(([ordered]@{ ok = $false; error = $msg } | ConvertTo-Json -Compress))
  exit 1
}
'@

$guestStatusTemplate = @'
$ErrorActionPreference = 'Stop'
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $gateway = '@@GATEWAY@@'
  $guestIp = '@@GUESTIP@@'
  $addr = Get-NetIPAddress -AddressFamily IPv4 -IPAddress $guestIp -ErrorAction Stop | Select-Object -First 1
  $idx = [int]$addr.InterfaceIndex
  $gw = @(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -InterfaceIndex $idx -ErrorAction SilentlyContinue | Where-Object { $_.NextHop -eq $gateway }) | Select-Object -First 1
  $dnsNow = @((Get-DnsClientServerAddress -InterfaceIndex $idx -AddressFamily IPv4 -ErrorAction SilentlyContinue).ServerAddresses)
  $inet = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
  $proxyNow = $(if ($inet -and [int]$inet.ProxyEnable -eq 1 -and $inet.ProxyServer) { [string]$inet.ProxyServer } else { $null })
  $http = [ordered]@{ tested = $false; ok = $false; status = $null; error = $null }
  try {
    $resp = Invoke-WebRequest -Uri '@@TESTURL@@' -UseBasicParsing -TimeoutSec 10 -MaximumRedirection 3 -ErrorAction Stop
    $http.tested = $true
    $http.status = [int]$resp.StatusCode
    $http.ok = ($http.status -ge 200 -and $http.status -lt 400)
  } catch {
    $http.tested = $true
    $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
    $http.error = $msg.Substring(0, [Math]::Min(180, $msg.Length))
  }
  $gwOk = ($null -ne $gw)
  $dnsOk = ($dnsNow.Count -gt 0)
  [Console]::Out.Write(([ordered]@{
    ok = ($gwOk -and $dnsOk); interfaceIndex = $idx; gatewayOk = $gwOk;
    gateway = $(if ($gw) { [string]$gw.NextHop } else { $null }); dnsOk = $dnsOk; dns = $dnsNow; proxy = $proxyNow; internet = $http
  } | ConvertTo-Json -Depth 5 -Compress))
} catch {
  $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
  [Console]::Out.Write(([ordered]@{ ok = $false; error = $msg } | ConvertTo-Json -Compress))
  exit 1
}
'@

function Expand-GuestScript([string]$Template, [string]$GuestProxy = '') {
  $dnsArray = (@($dnsList | ForEach-Object { "'" + ($_ -replace "'", "''") + "'" }) -join ',')
  return $Template.Replace('@@GATEWAY@@', ($Gateway -replace "'", "''")).Replace('@@GUESTIP@@', ($GuestIp -replace "'", "''")).Replace('@@DNSARRAY@@', $dnsArray).Replace('@@TESTURL@@', ($TestUrl -replace "'", "''")).Replace('@@PROXY@@', ($GuestProxy -replace "'", "''"))
}

function Get-VmState {
  try {
    Import-Module Hyper-V -ErrorAction Stop
    $vm = Get-VM -Name $VmName -ErrorAction Stop
    return [string]$vm.State
  } catch {
    return ('Error: ' + $_.Exception.Message)
  }
}

try {
  $admin = Get-AdminState
  if ($Action -eq 'status') {
    $nat = Get-NatInfo
    $vmState = Get-VmState
    $guest = [ordered]@{ checked = $false; reason = "VM state is $vmState" }
    if ($vmState -eq 'Running') {
      $rawGuest = Invoke-GuestPowerShell (Expand-GuestScript $guestStatusTemplate)
      if ($null -ne $rawGuest) { $guest = $rawGuest }
    }
    $healthy = ($nat.ok -eq $true) -and ($guest.checked -eq $true) -and ($guest.ok -eq $true) -and ($guest.internet.ok -eq $true)
    Emit-Result ([ordered]@{ ok = $true; action = 'status'; healthy = [bool]$healthy; admin = $admin; vmState = $vmState; nat = $nat; guest = $guest; gateway = $Gateway; dns = $dnsList; testUrl = $TestUrl; proxyMode = $ProxyMode }) 0
  }

  if (-not $admin) {
    Emit-Result ([ordered]@{ ok = $false; action = $Action; error = 'Administrator privileges are required to change VM internet access (WinNAT).' }) 1
  }
  $vmState = Get-VmState
  if ($Action -eq 'enable') {
    if ($vmState -ne 'Running') {
      Emit-Result ([ordered]@{ ok = $false; action = 'enable'; error = "VM '$VmName' is $vmState, not Running. Start the VM first (first CUA call starts it), then enable internet access again." }) 1
    }
    $hostIp = Get-NetIPAddress -AddressFamily IPv4 -IPAddress $Gateway -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -eq $hostIp) {
      Emit-Result ([ordered]@{ ok = $false; action = 'enable'; error = "Host internal address $Gateway was not found; check the Hyper-V internal switch setup." }) 1
    }
    $proxyPlan = Resolve-ProxyPlan
    if ($proxyPlan.ok -ne $true) {
      Emit-Result ([ordered]@{ ok = $false; action = 'enable'; error = $proxyPlan.error }) 1
    }
    $nat = Get-NatInfo
    if ($nat.available -ne $true) {
      Emit-Result ([ordered]@{ ok = $false; action = 'enable'; nat = $nat; error = 'WinNAT (NetNat module) is unavailable on this host.' }) 1
    }
    $natCreated = $false
    if ($nat.present -eq $true) {
      if ($nat.ok -ne $true) {
        Emit-Result ([ordered]@{ ok = $false; action = 'enable'; nat = $nat; error = $nat.error }) 1
      }
    } else {
      try {
        New-NetNat -Name $NatName -InternalIPInterfaceAddressPrefix $Prefix -ErrorAction Stop | Out-Null
        $natCreated = $true
      } catch {
        Emit-Result ([ordered]@{ ok = $false; action = 'enable'; error = ('Creating WinNAT failed: ' + $_.Exception.Message) }) 1
      }
    }
    $relayReady = $false
    if ($proxyPlan.relay -eq $true) {
      $relay = Set-ProxyRelay $proxyPlan.host $proxyPlan.port
      if ($relay.ok -ne $true) {
        if ($natCreated) { try { Remove-NetNat -Name $NatName -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch {} }
        Emit-Result ([ordered]@{ ok = $false; action = 'enable'; error = $relay.error }) 1
      }
      $relayReady = $true
    }
    $guest = Invoke-GuestPowerShell (Expand-GuestScript $guestEnableTemplate $proxyPlan.guestProxy)
    if ($null -eq $guest -or $guest.ok -ne $true) {
      if ($relayReady) { Remove-ProxyRelay }
      if ($natCreated) { try { Remove-NetNat -Name $NatName -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch {} }
      try { Invoke-GuestPowerShell (Expand-GuestScript $guestDisableTemplate) | Out-Null } catch {}
      $detail = if ($guest -and $guest.error) { [string]$guest.error } elseif ($guest -and $guest.internet -and $guest.internet.error) { [string]$guest.internet.error } else { 'guest network config or internet test failed' }
      Emit-Result ([ordered]@{ ok = $false; action = 'enable'; nat = (Get-NatInfo); guest = $guest; error = $detail }) 1
    }
    $natAfter = Get-NatInfo
    $proxyResult = [ordered]@{ mode = $proxyPlan.mode; guestProxy = $proxyPlan.guestProxy; relay = [bool]$proxyPlan.relay; relayPort = $(if ($proxyPlan.relay) { $ProxyRelayPort } else { $null }); host = $(if ($proxyPlan.host) { $proxyPlan.host } else { $null }); port = $(if ($proxyPlan.port) { $proxyPlan.port } else { $null }) }
    Emit-Result ([ordered]@{ ok = ($natAfter.ok -eq $true -and $guest.ok -eq $true); action = 'enable'; nat = $natAfter; guest = $guest; gateway = $Gateway; dns = $dnsList; testUrl = $TestUrl; natCreated = $natCreated; proxy = $proxyResult }) 0
  }

  if ($Action -eq 'disable') {
    $natBefore = Get-NatInfo
    $removeError = $null
    if ($natBefore.present -eq $true) {
      try { Remove-NetNat -Name $NatName -Confirm:$false -ErrorAction Stop | Out-Null } catch { $removeError = $_.Exception.Message }
    }
    Remove-ProxyRelay
    $guest = [ordered]@{ checked = $false; skipped = $true; reason = "VM state is $vmState" }
    if ($vmState -eq 'Running') {
      $guest = Invoke-GuestPowerShell (Expand-GuestScript $guestDisableTemplate)
    }
    $natAfter = Get-NatInfo
    $guestOk = ($guest.checked -eq $false -or $guest.ok -eq $true)
    $ok = ($null -eq $removeError) -and ($natAfter.present -ne $true) -and $guestOk
    Emit-Result ([ordered]@{ ok = $ok; action = 'disable'; nat = $natAfter; guest = $guest; gateway = $Gateway; error = $(if ($removeError) { $removeError } elseif (-not $guestOk -and $guest.error) { $guest.error } else { $null }) }) $(if ($ok) { 0 } else { 1 })
  }

  Emit-Result ([ordered]@{ ok = $false; action = $Action; error = 'Unknown action' }) 1
} catch {
  $msg = ($_.Exception.Message -replace '[^\x20-\x7E]', '?')
  Emit-Result ([ordered]@{ ok = $false; action = $Action; error = $msg }) 1
}
