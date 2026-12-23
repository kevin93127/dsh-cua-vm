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
| 网络 | Hyper-V Internal vSwitch `DSH-CUA-Internal`；host `192.168.250.1/24`，guest `192.168.250.10/24`，**无默认网关/无外网** |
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
4. 接入 Hyper-V Internal vSwitch `DSH-CUA-Internal`，host 配 `192.168.250.1/24`，guest 配静态 `192.168.250.10/24`（无网关、无 DNS，无外网）。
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
4. 用户在「设置 → CUA 虚拟机 → VM 可视化」打开开关并选择模式（适配副屏 / 右下角 / 左下角）。`display.visible` 打开时插件也会尝试写入该键，但首次写入后仍需重启 guest；如 SSH 写注册表失败，请按上面步骤用 guest 管理员处理。
5. VM 窗口是 VMConnect 基本会话、可交互；若看到「显示配置/增强会话」对话框，说明基本会话设置未生效，请先重启 guest，不要继续在增强会话中操作。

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
