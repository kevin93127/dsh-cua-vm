# DSH CUA 虚拟机配置指南

本文件由「CUA 虚拟机」设置页的「一键配置 CUA 虚拟机」按钮所启动的会话阅读。目标是让 `dsh-cua-vm` 插件满足执行条件：

- 宿主机已启用 Hyper-V 且当前 DSH 宿主进程有管理员权限；
- 已有目标 VM（默认 `DSH-CUA-PoC`），且处于 Running / Off / Saved / Paused；
- host 侧 SSH key 与 `known_hosts` 存在；VM 运行时，`ssh` 能通过 guest agent 的 named pipe 桥接执行 `bridge.mjs --ping` 并得到 `{"type":"pong"}`；
- 插件自身的 `cua-vm` provider 才能挂到 DSH 的 computer-use 单槽上，并且 **不回退** 到宿主机的 `cua-windows`。

> 安全边界：CUA 的截图、鼠标、键盘、剪贴板、应用窗口全部在 guest 的交互式 Windows 会话中。宿主机的普通文件/终端工具仍按用户确认的范围运行在 host；不要把 `cua-windows` 重新启用当作「回退」。

## 1. 先运行只读体检

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<pluginDir>\scripts\cua-vm-doctor.ps1" `
  -VmName "DSH-CUA-PoC" -SshHost "192.168.250.10" -SshUser "cua" `
  -KeyFile "<stateDir>\ssh\id_ed25519" -KnownHostsFile "<stateDir>\ssh\known_hosts"
```

实际的一键配置会话会把 `<pluginDir>` / `<stateDir>` 展开成绝对路径并调用同一条命令。`-VmName` 及 SSH 参数以当前插件配置为准。

体检会输出可读的 `[OK]/[WARN]/[FAIL]` 行，以及 `---RESULT_JSON---` 后的一行 JSON。**以 JSON 的 `ok` 为准**：

- `ok: true`：已经满足门控。不要改任何东西；在配置会话里写 `setup-report.md`，用一两句话告诉用户已就绪，然后结束。
- `ok: false`：按 `errors` 逐项处理（见下文）。只修缺失项；已有且通过的项不要重建。

## 2. 参考部署规格（默认配置）

插件默认配置对应一台已准备好的 Windows 10/11 guest（名称、IP、密钥路径等可通过 `lib/defaults.mjs` 或 profile patch 修改）。以下为默认/参考值：

| 项 | 值 |
|---|---|
| Hyper-V VM | `DSH-CUA-PoC`，Gen2，4 vCPU，动态内存 3–8 GB，vTPM + Secure Boot |
| 网络 | Hyper-V Internal vSwitch `DSH-CUA-Internal`；host `192.168.250.1/24`，guest `192.168.250.10/24`；**默认 host-only、无默认网关/无外网**；可在设置页打开「允许 VM 访问互联网（NAT）」开关立即启用 NAT 外网 |
| guest | **Windows 10 2004+（build 19041+）或 Windows 11，x64**；自动登录本地账户 `cua`，桌面会话 |
| SSH | Windows OpenSSH Server，端口 22；guest 防火墙只允许 host `192.168.250.1`；只允许该 host 的 ed25519 key |
| host 密钥 | `$DSH_HOME\cua-vm\ssh\id_ed25519`、`id_ed25519.pub`、`known_hosts`（不要打印私钥） |
| guest 目录 | `C:\cua-vm\`：`node.exe`、`agent.mjs`、`bridge.mjs`、`cua-windows\`、启动脚本 |
| 登录自启 | 计划任务 `DSH-CUA-VM-Agent` 在 `cua` 登录时启动隐藏的 agent；agent 负责启动唯一的 `dsh-cua-windows.exe --serve`，并在 `\\.\pipe\dsh-cua-vm-agent` 上等待 host bridge |
| 插件配置 | 安装到当前 profile（如 `desktop`）；`ui-cua` 保留，内置 `cua-windows`/`frame-forwarding`/`app-cast`/`cua-animations` 由 `dsh-cua-vm` 的 bundle patch 禁用。**必须先在「插件 → 内置插件配置」开启「自动电脑操作」**；未开启时设置页显示「未启用（需开启「自动电脑操作」）」告警，CUA 工具不会挂载（VM 就绪不等于 CUA 可用） |

辅助检查命令（只读）：

```powershell
Get-VM -Name DSH-CUA-PoC | Select-Object Name,State,Generation,ProcessorCount
Get-VMSwitch -Name DSH-CUA-Internal | Select-Object Name,SwitchType
Get-NetIPAddress -InterfaceAlias 'vEthernet (DSH-CUA-Internal)' -AddressFamily IPv4
```

## 3. 常见失败与修复

### A. Hyper-V 未启用 / 权限不足

`hyperv.vm` 失败，且 `Get-VM` 报告找不到 cmdlet 或拒绝访问：

1. 确认是 64 位 Windows 11 Pro/Enterprise/Education（DSH Desktop 官方支持、已实测）或 Windows 10 2004+（host 为 best-effort、未实测），且 CPU 虚拟化开启。
2. 启用功能（管理员 PowerShell）：

   ```powershell
   Enable-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All -All -NoRestart
   ```

3. **必须重启**；先向用户说明并取得同意，记录到 `setup-workspace/setup-report.md`。重启后重新点一次「一键配置」或重新运行体检。
4. 如果 DSH 不是以管理员身份运行，先让用户以管理员身份启动 DSH（不要自行用未受控脚本提权）。

### B. Hyper-V 可用，但找不到 VM（`hyperv.vm` 失败 / `VM 'DSH-CUA-PoC' not found`）

当前交付版**不包含**自动从零安装 Windows 10/11 guest 的无值守安装器，也没有捆绑 Windows ISO。需要用户参与：

1. 向用户说明需要 Windows 10 x64 ISO（2004/build 19041 或更高，推荐 22H2）或 Windows 11 x64 ISO（或已有可用的 VM 磁盘）及许可；不要静默下载或接受许可。DSH 官方目前声明 Windows 11 x64；本插件的 Win10 guest 为兼容支持。
2. 由用户在有管理员权限的 Hyper-V 环境中创建 VM（Generation 2、vTPM、Secure Boot；建议 4 vCPU / 3–8 GB 动态内存 / 至少 25 GB 磁盘）。可使用自备的 Windows 10/11 x64 ISO 与 `Autounattend.xml` / answer ISO 完成无人值守安装（本发布版不附带安装器）。
3. 给 guest 安装 Windows 10（19041+）或 Windows 11、设置自动登录的本地用户 `cua`，确保桌面会话在无人值守时保持登录且不自动锁屏。
4. 接入 Hyper-V Internal vSwitch `DSH-CUA-Internal`，host 配 `192.168.250.1/24`，guest 配静态 `192.168.250.10/24`（默认无网关、无 DNS，无外网；需要网页操作时在设置页打开联网开关，见下方 F 节）。
5. 在 guest 内：

   - 启用 OpenSSH Server（需要临时联网或离线 Feature-on-Demand 源）：`Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0`；把 `sshd` 设为自动启动。
   - 创建/放置 host 登录用的 ed25519 公钥到 `C:\ProgramData\ssh\administrators_authorized_keys`（`cua` 在 Administrators 组时 sshd 走这个文件），ACL 只保留 Administrators / SYSTEM。
   - 让 `C:\cua-vm\` 具备本插件 `guest/` 下的 `agent.mjs`、`bridge.mjs`、`run-agent.cmd`、`run-agent-hidden.vbs`；复制 `C:\Windows\System32\OpenSSH\` 的 ssh 客户端以外的 helper：把安装的 dsh-cua-windows 的 `native\bin\win-x64` 整个目录复制为 `C:\cua-vm\cua-windows\`，并把 host Node 24 的 `node.exe` 复制为 `C:\cua-vm\node.exe`（Win10 如遇 Node 24 兼容问题可改用 Node 22 LTS x64）。
   - 注册计划任务 `DSH-CUA-VM-Agent`（用户 `cua`，Interactive，登录时运行 `wscript.exe //B //Nologo C:\cua-vm\run-agent-hidden.vbs`），启动后 `C:\cua-vm\agent.log` 应出现 `agent listening`。
   - 防火墙只允许 host 源地址访问 TCP 22：`Set-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -Profile Any -RemoteAddress 192.168.250.1`。

6. 生成 host ed25519 密钥（如果 `$DSH_HOME\cua-vm\ssh\id_ed25519` 不存在），把公钥写入 guest；用 `ssh-keyscan`/首次连接建立 `known_hosts` 后，确认 `-o StrictHostKeyChecking=yes` 能登录。私钥 ACL 应保持仅 Administrators / SYSTEM / 当前用户可读。
7. 重新运行体检直到 `ok: true`。

> 如果只缺 Windows 10/11 安装或 guest 首次配置，请把当前阻塞点、可复用的安装材料路径和需要用户决策的事项（ISO 路径、是否下载、是否重启、授权）明确写进报告；不要宣称「已一键完成」。

### C. VM 存在，但 Running 时 `guest.agent` 失败

1. 先确认 VM 内已登录到桌面（自动登录失效或锁屏时，先让用户处理；CUA 不提供无人解锁）。
2. 尝试启动 agent 任务（在 guest 内）：
   ```powershell
   Start-ScheduledTask -TaskName DSH-CUA-VM-Agent
   Get-Content C:\cua-vm\agent.log -Tail 20
   ```
3. 检查 `sshd`、guest 防火墙、host key 与 guest authorized key；可以在 host 上直接运行 `ssh -v -i <key> ... cua@192.168.250.10` 看握手失败点。
4. 如果 agent 的 `dsh-cua-windows.exe` 缺失/版本不匹配：从本机 DSH 安装的 `resources\app.asar.unpacked\node_modules\@deepseek-ai\dsh-cua-windows\native\bin\win-x64` 复制整个目录到 guest `C:\cua-vm\cua-windows\`（不要复制用户业务数据），重启 agent 任务。
5. 修复后重跑体检；`bridge.mjs --ping` 必须返回 `{"type":"pong"}`。

### D. VM Off / Saved

这是正常状态：插件在首次 CUA 调用时会自动 `Start-VM` 并等待 guest agent，然后挂载。体检会输出 warning 并 `ok: true`。如果用户要求现在验证 guest agent，可在得到同意后先 `Start-VM -Name DSH-CUA-PoC` 等它进入桌面再跑一次体检。

### E. 启用 VM 可视化（可选，默认关闭）

仅当用户想看到 VM 窗口时处理。`guest.basicSession` 为 warning 不影响 CUA 本身，只影响 VM 可视化的基本会话。推荐使用每 guest 的注册表设置，而不是关闭整个 host 的增强会话：

1. 在 guest 内以管理员身份写入（Windows 10 1809+ / Windows 11 支持）：
   ```powershell
   reg add "HKLM\Software\Microsoft\Virtual Machine\Guest" /v DisableEnhancedSessionConsoleConnection /t REG_DWORD /d 1 /f
   ```
2. **重启 guest**（必须；注册表在 guest 启动/会话连接时读取）。重启前 VMConnect 仍可能进入增强会话。
3. 重启后重新体检；`guest.basicSession` 应为 `[OK]`。
4. 用户在「设置 → CUA 虚拟机 → VM 可视化」打开开关并选择模式（适配副屏 / 右下角 / 左下角）。若 guest 基本会话设置尚未生效，插件会自动写入该键、重启 guest 一次并等待就绪，然后打开窗口；设置页会显示进度/失败原因。若自动重启失败，可按上面 1–3 步用 guest 管理员手动处理。
5. VM 窗口是 VMConnect 基本会话、可交互；若自动流程失败后看到「显示配置/增强会话」对话框，说明基本会话设置仍未生效，请先按上面步骤重启 guest，不要继续在增强会话中操作。

### E1. CUA 模式（0.2.9+）

设置页「CUA 模式」提供三种选择（持久化到状态目录 `cua-mode.json`，默认 `auto`）：

1. **优先 VM CUA，按会话需要自动切换（默认）**：绝大多数任务在隔离 VM 中完成——开启 VM 联网后可浏览网页/下载，使用共享文件夹可读写 host↔guest 同步目录，guest 内应用/文档/文件处理照常。仅当任务明确需要宿主独有能力时，agent 才通过 `cua_target({ target: "host", reason })` 申请临时切换：操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置（Hyper-V、宿主系统/代理等），或直接操作仅存在于宿主桌面的窗口/未共享到 guest 的宿主路径。DSH 弹出确认问题（允许临时切换到宿主 CUA / 保持 VM CUA），用户同意后才切宿主；租约 15 分钟、本轮 `turn/end` 或 `agent/disposed` 自动切回 VM，也可 `cua_target({ target: "vm" })` 主动切回；同一时间仅一个会话可持有租约。
2. **仅使用 VM CUA**：任何 CUA 操作只在隔离 VM 中；`cua_target(host)` 被拒绝，绝不切宿主。开启 VM 联网后网页浏览/下载仍可完成；共享文件夹可读写 host↔guest 指定目录；guest 内应用/文档处理照常。仅宿主独有能力会受限或无法完成：操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置（Hyper-V、宿主系统/代理等）、直接操作仅存在于宿主桌面的窗口或未共享到 guest 的宿主路径。
3. **手动切换**：CUA 指向环境只由设置页的「切到宿主 CUA」/「切回 VM CUA」按钮改变；插件不会按任务自动切换、不会轮末或超时自动回切；`cua_target` 不改变目标（会提示用户到设置页手动切换）。切到宿主后 `cua_run_code` 会操作宿主桌面；切换会释放/重装 VM provider，可能关闭 VM 窗口并按生命周期设置关闭 VM。

- 切换模式时会先把 CUA 切回 VM，并清理自动租约/待确认占位；手动按钮只在手动模式下显示。
- 0.2.7–0.2.8 的实验性 `host-proto` / `host-proto-session` / `host-proto-read` 调试 action 已在 0.2.9 移除；对应接口为 `set-cua-mode` / `manual-cua-target`。

### F. VM 联网（NAT 外网，默认关闭；设置页开关立即生效）

默认 host-only 下 guest 无法访问公网；做网页操作时在「设置 → CUA 虚拟机 → VM 联网（NAT 外网）」打开「允许 VM 访问互联网（NAT）」开关即可，**无需再点一键配置**：

1. 开关调用 `scripts/cua-vm-network.ps1 -Action enable`：宿主创建 WinNAT `DSH-CUA-NAT`（`192.168.250.0/24`），guest 设置默认网关 `192.168.250.1` 与 DNS `223.5.5.5,1.1.1.1`，并请求 HTTPS 测试页；只有验证通过才保存为开启。
2. 关闭开关调用同一脚本 `-Action disable`：移除 WinNAT、清除 guest 默认网关/DNS，恢复 host-only。
3. 前置条件：host 有管理员权限、WinNAT（`Get-Command New-NetNat` 可用）、VM 为 **Running**（VM Off 时开启会报错，先启动 VM/首次 CUA 调用后再打开）；host 自身能访问公网。
4. 一键配置会话在开关开启时带 `-Internet` 运行 `scripts/cua-vm-doctor.ps1`，检查 `host.networkNat`、`guest.defaultGateway`、`guest.dns`、`guest.internet`；缺失时先执行幂等 enable，再重跑体检；开关关闭时保持 host-only，不去配置 NAT。
5. 手工诊断/修复命令（路径按当前 profile 调整）：
   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<plugin>/scripts/cua-vm-network.ps1" -Action status -VmName "DSH-CUA-PoC" -KeyFile "<DSH_HOME>\cua-vm\ssh\id_ed25519" -KnownHostsFile "<DSH_HOME>\cua-vm\ssh\known_hosts"
   # 幂等启用/关闭（管理员）
   ... -Action enable
   ... -Action disable
   ```
6. **安全影响**：开启后 guest 获得公网出站能力，原 host-only 网络隔离被削弱；DNS 使用公共解析。请只在需要网页操作时开启，用完关闭。默认仍为关闭。
7. 已知边界：未实测 host 重启后 WinNAT 与 `route -p` 的持久性；如重启后网络不可用，重新关闭/打开开关或运行一次 enable 即可修复。

联网方式（设置页「联网方式」+「应用联网方式」）：

- `direct`（默认）：直连 NAT，不设置 guest 代理。
- `host`：读取 host WinINET 系统代理（如 `127.0.0.1:4780`）；回环代理会经 `netsh interface portproxy` 在 `192.168.250.1:47800` 转发，并加仅允许 guest 的防火墙规则；guest WinINET 设为 `192.168.250.1:47800`、绕过 `192.168.250.*`。关闭联网时删除转发/防火墙规则并清除 guest 代理。
- `custom`：guest 使用填写的 `host:port`，不自动做宿主转发。
- 对应脚本参数：`-ProxyMode direct|host|custom -ProxyHost <host> -ProxyPort <port>`；`-Action status` 返回 `proxyMode`，`enable` 成功返回 `proxy:{mode,guestProxy,relay,relayPort,host,port}`。

### G. guest 分辨率（默认自动跟随窗口模式；可手动覆盖）

- 设置页「guest 分辨率」：`自动（跟随窗口模式）`（默认）/ `1600×900` / `1920×1080` / `2560×1600`。
- 自动规则：窗口可见且为「适配副屏」→ 按所选副屏逻辑尺寸（物理像素 ÷ 宿主 DPI scale，再扣除约 16×64 逻辑像素窗口 chrome 余量）选择不超过该尺寸、宽高比最接近的可用模式（当前副屏 3120×2080 @200% → 逻辑 1560×1040 → 可用区约 1544×976 → `1440×900`）；固定角落或窗口关闭 → `1920×1080`。手动选择覆盖自动结果。修改窗口模式/副屏时若为自动会重新计算并应用。
- VMConnect 会在 guest 分辨率变化后自动调整窗口大小；插件会在分辨率应用完成后重新应用目标窗口矩形（设置保存流程与 onReady 均如此），确保模式切换后窗口不跨屏、不撑出所选显示器。
- 实测：SSH 会话中的 `System.Windows.Forms.Screen` 是 `WinDisc 1024×768` 非交互桩显示，**不是** CUA 实际桌面；CUA 的 `cua` console 会话在视频模式 `Maximum 2560×1600` 下实际为 `\\.\DISPLAY1`，分辨率与 `Win32_VideoController` 一致。helper 通过一次性交互式计划任务（`cua` 用户、`/it /rl highest`）在 console 会话执行 `ChangeDisplaySettingsEx(..., CDS_UPDATEREGISTRY)`，并用 `Win32_VideoController` 校验；实测 1600×900、1920×1080、2560×1600 可在线切换且持久化。
- 若目标模式返回 `-2`（BADMODE）：关闭 VM 后在管理员 PowerShell 执行以下命令再启动（当前测试 VM 已设置）：
  ```powershell
  Set-VMVideo -VMName "DSH-CUA-PoC" -ResolutionType Maximum -HorizontalResolution 2560 -VerticalResolution 1600
  ```
- VM Off 时设置会保存并在状态中记录失败，待 VM 就绪/下次通道建立重试；`doctor -GuestResolution "1920x1080"` 校验 `guest.resolution`。
- 手工命令：`scripts/cua-vm-guest-settings.ps1 -Action set-resolution -Width 1920 -Height 1080 -VmName ... -KeyFile ... -KnownHostsFile ...`

### H. guest UAC（默认保持开启；关闭开关需重启）

- 设置页「关闭 guest UAC（允许管理员进程静默提权）」默认关闭。
- 不开启时：UAC 安全桌面提示 CUA 无法操作；可通过「VM 可视化」窗口人工点 UAC，或避免触发提权。
- 开启时：helper 仅写 guest `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System\EnableLUA=0`（恢复为 `1`）；**必须重启 guest 才生效**，插件不会自动重启；重启后 guest 内管理员应用可静默提权，风险仅接受于隔离 VM，用完可关闭开关并重启恢复。
- `doctor -ExpectUacOff` 检查 `EnableLUA=0`；注意它只校验注册表目标值，刚写入后/重启前即显示 OK 并不代表 UAC 已实际关闭。设置页反馈与 `guestResult.needsReboot` 会提示重启。
- 手工命令：`scripts/cua-vm-guest-settings.ps1 -Action set-uac -EnableLUA 0|1 ...`

### I. guest 时区（跟随 host / 自定义 Windows 时区 ID）

- 设置页「guest 时区」：`跟随 host 时区`（默认）或 `自定义时区`，填写 Windows 时区 ID（如 `China Standard Time`、`UTC`、`Tokyo Standard Time`）；通过 `tzutil /s` 立即生效。语言、输入法、区域格式不自动改，需在 guest 内手动设置。
- 手工命令：`scripts/cua-vm-guest-settings.ps1 -Action set-timezone -TimezoneId "host|China Standard Time|UTC" ...`

### J. 共享文件夹（默认关闭；SSH/SCP 同步）

- 设置页「共享文件夹（host ↔ guest）」：默认关闭；打开后 host `$DSH_HOME\cua-vm\shared` ↔ guest `C:\cua-vm\shared`。
- 「同步到 guest」：host 目录打包 zip → SCP 到 guest → `Expand-Archive -Force` 到 guest 目录；「从 guest 取回」反向。只复制/覆盖，不删除目标端多余文件；仅此目录，不暴露 host 磁盘。
- 可勾选「每次 CUA 通道就绪时自动同步 host→guest」；实现于 provider `onReady`（新 CUA 通道/就绪），非每次输入前同步，且为后台异步；重要文件请先手动同步并等成功提示。依赖 host `scp.exe` 与 guest OpenSSH；VM Off 时返回错误。
- 手工命令：`scripts/cua-vm-shared-folder.ps1 -Action status|sync-in|sync-out -SharedDir "<stateDir>\shared" ...`

### K. VM 生命周期与资源告警

- 设置页「VM 生命周期」：空闲自动关机（不自动/15/30/60 分钟）、首次 CUA 调用自动启动 VM、停用/卸载插件时关闭 VM。修改即时更新 lifecycle 并保存 `guest.json`，优先于 profile 配置；插件内置默认空闲为 **0（不自动关机）**、自动启动开、停用时关机开（README 示例/profile 的 `idleShutdownMinutes: 15` 会覆盖默认，直到在设置页保存新值）。
- 空闲关机仅在无 CUA 通道打开时按 `lastActivity` 判断；已确认真实 desktop profile 的 idle=15 会在无人使用约 15 分钟后关闭 VM（有时刚手动启动也会被下一分钟 tick 关掉）；需要长时间网页操作时在设置页设「不自动关机」。
- `vm.resources` 为 warning 级检查：vCPU（<4 告警）、启动内存（<4 GB 告警）、动态最大内存、VHDX 容量、guest C: 剩余空间（<10 GB 告警）；不阻塞 `ok:true`，不自动修改 Hyper-V 资源。

### L. 本次未纳入 / 有意边界（仅文档）

- 保持唤醒/不锁屏/不休眠：不做；当前 guest AC 策略不关屏/不休眠，DC 可能关屏/睡眠；请自行在 guest 调整。
- host 浏览器 Profile 导入：不做；guest 浏览器 profile 自身持久化，在 guest 登录一次即可；不搬运 host cookie/密码/扩展。
- host↔guest 剪贴板共享：不做；guest 内 copy/paste 与 CUA `paste(text)` 正常，跨机剪贴板保持隔离；跨机文字可发对话或走共享文件夹。
- 语言/输入法/区域格式：不自动同步；在 guest 手动设置。
- 宿主应用/宿主磁盘直通：不提供；CUA 仍只操作 guest，文件通过共享文件夹显式交换。
- `frame-forwarding` / `app-cast` / `cua-animations`：宿主屏幕预览功能被插件禁用，用「VM 可视化」窗口查看 guest。

## 4. 完成后的动作

- 把体检结果、实际运行过哪些命令、遗留风险写入配置会话工作目录的 `setup-report.md`。
- 简体中文总结：哪些检查通过、哪些没有、用户下一步做什么。
- 如果 `ok: true`：告诉用户回到「设置 → CUA 虚拟机」点「刷新状态」，或者等待最多 15 秒让插件自动复检；CUA provider 会在门控通过后挂载，无需手动改 profile。
- 如果不是 `ok`：保持沉默门控（不挂载 CUA 工具、不回退 host CUA），并说明缺什么。

## 5. 验收要点（排查时用）

- 插件门控通过后，`GET /api/cua-vm` 应显示 `cua.enabled=true`、`cua.installed=true`，VM 运行且 agent 可达时为 `status:"ready"`。
- 未开启 VM 可视化时，CUA 操作只应出现在 guest 的 `listApps` / 窗口树 / 截图中；host 的 `listApps` 与此无关。开启 VM 可视化后，宿主桌面的 VMConnect 窗口会显示同一 guest 画面。
- 停掉 VM 或 SSH 后，CUA 请求应返回明确错误，且不得出现 host 窗口；重新启动后可恢复。
- `desktop-vm` profile 中不得同时激活 `cua-windows`。
