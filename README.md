# dsh-cua-vm

把 DeepSeek Harness（DSH）的「自动电脑操作（Computer Use）」限定在一台独立的 Windows 11 Hyper-V 虚拟机里的 DSH 插件。

CUA 的截图、UIA、鼠标、键盘与剪贴板全部发生在 guest；插件用 VM 后端的 `cua-vm` 替换 DSH 内置的宿主 `cua-windows`，并**永不回退到宿主机 CUA**。

- 运行环境：DSH 0.16.0（`dsh` 0.3.0-rc.2），Windows 11 x64
- 包名：`dsh-cua-vm`
- 当前版本：`0.1.0`

## 特性

- **完整替换宿主 CUA**：共享 DSH 的 `cua` / `cua_run_code`、工具审批、应用授权与截图机制，但 `listApps`、窗口、UIA、输入和剪贴板都只针对 guest。
- **静默门控**：执行条件不满足（VM 未配置、Hyper-V 不可用等）时，不挂载 CUA 工具、不弹窗、不改动宿主界面，也不回退 host CUA；条件补齐后自动挂载。
- **VM 自动启停**：首次 CUA 请求时按需启动 VM 并等待 SSH + guest agent；`shutdownOnDisable` 在插件释放时优雅关机。
- **设置页**：「设置 → CUA 虚拟机」显示状态，并可一键创建「配置 CUA 虚拟机」会话完成体检/配置。
- **可逆卸载**：禁用 `cua-windows` 等内置插件的规则写在插件自己的 bundle patch 中；卸载 bundle 后宿主 CUA 自动恢复，无需手工改回配置。

## 架构

```
Host (DSH)
  index.mjs (provider)  ── installCua() ── shared CUA tools / approvals
        │  SSH stdio (SshChannel)
  api.mjs  ── /api/cua-vm + one-click setup session
  client.js ── 设置 → CUA 虚拟机
        │
        ▼  ssh.exe  →  guest  bridge.mjs  →  named pipe
Guest Windows 11 VM (interactive session)
  agent.mjs  ── dsh-cua-windows.exe --serve (single helper service)
```

- `index.mjs`：注入始终可用的基础服务；在 `ui-cua` 开启时通过可选注入取得 `computerUse`/`cuaEnabled`，门控通过后调用 `installCua`。
- `api.mjs`：始终加载的设置页 API 与一键配置会话入口（不依赖 CUA 开关）。
- `client.js`：注册「设置 → CUA 虚拟机」页面。
- `lib/ssh-channel.mjs`：自定义 `NativeChannel`，把原生 JSONL 请求经 SSH → guest bridge → agent → helper 透传。
- `lib/lifecycle.mjs`：Hyper-V 状态、按需 `Start-VM`、等待 SSH/agent、优雅关机。
- `guest/`：guest 交互式会话中的 agent、SSH 桥、登录启动脚本。
- `docs/SETUP.zh.md`：一键配置会话使用的配置指南；`scripts/cua-vm-doctor.ps1` 只读体检脚本。

## 前置条件

插件**不会**自动下载 Windows ISO 或从零执行无人值守安装（`0.1.0` 范围外）。需要一台已准备好的 guest：

- Host：Windows 11 x64，已启用 Hyper-V；DSH 进程有管理员权限（启动 VM、读取 Hyper-V 状态）。
- VM：默认名称 `DSH-CUA-PoC`（Gen2、vTPM、Secure Boot、建议 4 vCPU / 3–8 GB 动态内存）；可重启，无需开机即用。
- 网络：专用 Hyper-V Internal vSwitch（默认 `DSH-CUA-Internal`）；host `192.168.250.1/24`，guest 静态 `192.168.250.10/24`；guest 无网关、无外网；不共享剪贴板/磁盘/USB/音频。
- Guest：Windows 11 x64，本地用户 `cua` 自动登录到桌面且不自动锁屏；已安装 OpenSSH Server（只允许 host key / host IP）；`C:\cua-vm\` 下准备好 Node、与宿主同版本的 `dsh-cua-windows` helper 及本插件 `guest/` 文件；计划任务在 `cua` 登录时启动隐藏 agent。
- Host 密钥：`$DSH_HOME\cua-vm\ssh\id_ed25519` 与 `known_hosts`（默认路径，可由配置覆盖）。

详细步骤、缺失项处理与边界见 [`docs/SETUP.zh.md`](docs/SETUP.zh.md)。一键配置会话会运行 `scripts/cua-vm-doctor.ps1` 体检并只修缺失项；管理员权限、重启、Windows ISO/授权、guest 锁屏仍需要用户决定。

## 安装

通过 DSH 的插件管理器安装 `dsh-cua-vm`（npm 包）。

插件的 `package.json` 声明了 `dsh.bundle.patch`（`cordis.patch.yml`）。安装为 profile bundle 后，加载时会：

- 禁用 `cua-windows`、`frame-forwarding`、`app-cast`、`cua-animations`；
- 挂载 `cua-vm` provider 与始终加载的 `cua-vm-api` 设置 API。

**不需要手动切换 profile 或编辑 `cordis.patch.yml`**。在支持的版本上 bundle 改变会热加载（本机 DSH 0.16.0 实测）；若未立即生效，按 DSH 的插件安装提示重启一次。

## 设置与一键配置

安装后，在「设置 → CUA 虚拟机」：

- 查看状态（已就绪 / VM 关机可按需启动 / 等待 guest / 未配置 / 不可用）、VM 状态、SSH、guest agent、CUA provider 是否已挂载；
- 「刷新状态」「重新检测」；
- **「一键配置 CUA 虚拟机」**：新建并打开标题为「配置 CUA 虚拟机」的会话，自动发送配置指南与只读体检命令，由该会话运行体检、写 `setup-report.md`，并只补齐缺失项。配置完成后设置页最多十几秒复检并自动挂载 provider。

该会话使用 host 终端/文件工具，不使用 CUA。不是全程无人值守：管理员/UAC、重启、ISO/授权、guest 锁屏都需要用户确认。

## 门控与生命周期

- **静默**：`ui-cua` 关闭，或 VM 不存在/Hyper-V 不可访问时，不挂载 CUA 工具、不弹窗、不报会话错误、不回退 host CUA。provider 每 15 秒复检；VM 补齐后自动挂载。
- **VM Off 是允许的**：门控通过后首个 CUA 请求自动 `Start-VM`，等待 Running、SSH key 与 `bridge.mjs --ping` 返回 pong 后再开始原生操作。
- **运行中失效**：已发起但失败的一次 CUA 调用会向模型/会话返回明确错误（例如 `SESSION_LOCKED`、EOF），不会改操作宿主机。
- **关闭 CUA 开关**：`ui-cua` 关闭 → provider 激活 scope 卸载；设置 API 仍在，方便重新开启或配置。
- **卸载**：移除 bundle 后，插件 patch 不再生效，`cua-windows` 等自动恢复默认启用；宿主 CUA 回到原来的配置。VM、VHDX、ISO、vSwitch、host 密钥、guest `C:\cua-vm` 与计划任务**不会**自动删除，需要另外清理（保留则便于重装复用）。不要只删除插件目录而保留 profile 的 bundle 项。
- `idleShutdownMinutes`（默认 15）：在没有打开的 CUA channel 且空闲超时后优雅关机；若 Agent 仍持有 channel，则不会触发。

## 配置

默认值位于 `lib/defaults.mjs`。可在 profile 的 patch 中为 `cua-vm` 行覆盖：

```yaml
- id: cua-vm
  config:
    vm:
      name: DSH-CUA-PoC
      autoStart: true
      bootTimeoutMs: 120000
      agentTimeoutMs: 90000
    ssh:
      host: 192.168.250.10
      port: 22
      user: cua
      keyFile: C:\path\to\id_ed25519
      knownHostsFile: C:\path\to\known_hosts
    guest:
      nodePath: C:\cua-vm\node.exe
      bridgePath: C:\cua-vm\bridge.mjs
    lifecycle:
      idleShutdownMinutes: 15
      shutdownOnDisable: true
```

`ui-cua` 的现有开关（`enabled` / `blockSystemInput` / preview 等）仍由 DSH 自动电脑操作设置管理；插件不覆盖这些偏好。

## 安全说明

- CUA 的目标仅为 guest；host 的窗口、鼠标、键盘、剪贴板不参与 CUA。
- Guest 网络为 host-only 内部网段，不提供外网；SSH 仅使用 ed25519 key，`known_hosts` 严格校验；不启用 VM 增强会话/剪贴板共享/RDP。
- 需要管理员权限的操作（Hyper-V 启停、配置引导中的部分步骤）会明确说明；不会静默重启、下载 ISO 或扩大权限。
- 插件不会修改 DSH 安装包 `app.asar`；运行时从 DSH 安装资源动态加载 `dsh-cua` 模块与 `dsh-cua-windows` helper。

## 已知限制

- 不包含从零安装 Windows 11 guest 的全自动流程；只支持已按前置条件准备的 VM。
- 未实测通过 npm 市场安装的完整 UI 流程；本地 bundle 安装与热加载已验证。
- 没有额外的 guest 焦点 helper；`FOREGROUND_DENIED` 等由 guest 桌面/策略导致的错误会按原样返回。
- Guest 锁屏后不会自动解锁；此时 CUA 返回 `SESSION_LOCKED`。
- `idleShutdownMinutes` 仅在无打开的 CUA channel 时生效，见上。
- 已在 DSH 0.16.0（Windows 11 host）+ Windows 11 guest 上验证：真实 CUA 启动 ISE / 截图 / typeText、静默门控、自动启停、一键配置会话、卸载后宿主 CUA 恢复、重装后 VM CUA 恢复。更详细的验证与开发记录不在 npm 包内，保留在项目交付记录中。

## 截图

以下截图来自 DSH 0.16.0 的真实测试环境。

「设置 → CUA 虚拟机」状态页：

![设置 → CUA 虚拟机](assets/screenshots/cua-vm-settings.png)

CUA 操作发生在 guest 内（宿主机界面不受影响）：

![guest 内 PowerShell ISE](assets/screenshots/guest-ise.png)

## 开发

本包为纯 ESM，无构建步骤；入口为 `index.mjs` / `api.mjs` / `client.js`。

```text
.
├─ index.mjs, api.mjs, client.js, cordis.patch.yml, package.json
├─ lib/{defaults,lifecycle,shared,ssh-channel,guidance}.mjs
├─ guest/{agent,bridge}.mjs + run-agent*.{cmd,vbs}
├─ docs/SETUP.zh.md
├─ scripts/cua-vm-doctor.ps1
└─ README.md, LICENSE, .gitignore
```

## License

MIT © 2026 kevin93127
