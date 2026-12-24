# dsh-cua-vm

把 DeepSeek Harness（DSH）的「自动电脑操作（Computer Use）」默认放在一台独立的 Windows 10/11 Hyper-V 虚拟机里运行的 DSH 插件：**让 CUA 在 VM 中独立操作、不打扰用户在宿主机上的正常使用，同时隔离自主操作对宿主桌面的风险**；并提供**可选的用户确认式宿主 CUA 切换**。

默认 CUA 的截图、UIA、鼠标、键盘与剪贴板都发生在 guest：插件用 VM 后端的 `cua-vm` 替换 DSH 内置的宿主 `cua-windows`；执行条件不满足时静默门控，不会静默切到宿主。当前版本（0.2.10）通过设置页「**CUA 模式**」提供三种模式——**优先 VM CUA，按会话需要自动切换（默认）／仅使用 VM CUA／手动切换**；宿主切换只用于宿主独有能力（操作宿主 DSH 客户端本身、管理宿主插件、修改宿主侧配置、操作仅宿主可见的窗口/未共享路径）。任务级宿主切换由 `cua_target` 工具发起，带用户确认、15 分钟会话租约、轮末自动回切与跨会话互斥。详见下文「CUA 模式与任务级宿主切换」。

- 运行环境：DSH 0.16.0（`dsh` 0.3.0-rc.2），host Windows 11 x64（DSH Desktop 官方支持并已实测）；host Windows 10 2004+ x64 为 best-effort（未实测）；guest 支持 Windows 10 2004+（build 19041+）x64 或 Windows 11 x64
- 包名：`dsh-cua-vm`
- 显示名称：插件页中文 `CUA 虚拟机 (dsh-cua-vm)`、英文 `CUA VM (dsh-cua-vm)`；配置页 `CUA 虚拟机`
- 当前版本：`0.2.11`（任务级宿主机 CUA）

## 目的与限制

**目的**：

- **隔离保护宿主**：让 DSH 的自主电脑操作默认只作用在独立、可重建的 Hyper-V VM 中，降低 agent 直接操作宿主桌面的风险。
- **减少对用户操作的打扰**：CUA 在 VM 中独立操作，用户在宿主机上的鼠标、键盘、焦点、剪贴板与当前窗口不会被 CUA 抢占；用户可以继续正常工作，不必等自动操作结束。VM 可视化只是把 VM 画面显示在宿主桌面，不改变 CUA 在 VM 内独立操作；只有显式切到宿主 CUA 的任务才会操作宿主桌面。
- **保留必要的宿主能力**：多数任务在 VM 内完成；只有宿主独有能力（操作宿主 DSH 客户端本身、管理宿主插件、修改宿主侧配置、操作仅宿主可见窗口或未共享到 guest 的宿主路径）才在用户确认后（auto 模式）或用户显式手动切换后访问宿主；也可选「仅使用 VM CUA」完全禁止宿主切换。
- **配套可用性**：插件同时提供 VM 启停、配置/体检、联网/共享文件夹/可视化等能力，使 VM 成为可日常使用的 CUA 环境。

**限制（使用前请先看）**：

- **平台与前提**：仅支持 Windows；host 需 Windows 11 x64（Win10 2004+ 为 best-effort、未实测）、Hyper-V、管理员权限；guest 需预先准备 Windows 10 2004+（build 19041+）或 Windows 11 并完成 SSH/agent 引导；需要开启 DSH「自动电脑操作」。插件不会自动下载 ISO、安装 Windows 或管理许可，不包含从零准备 VM 的无人值守流程；Win10 guest 未做完整实机 E2E。
- **不是防逃逸/反恶意软件沙箱**：Hyper-V VM 是隔离边界，但 guest 内应用、共享文件夹内容、guest 联网/代理以及 DSH 的 CUA 授权仍会按配置作用于 guest 或外部；不要将本插件当作运行不可信代码的强安全沙箱。安全边界详见下文「安全说明」。
- **宿主切换边界**：默认/仅 VM 模式下 CUA 不操作宿主；auto 模式只有 agent 判定为宿主独有能力并调用 `cua_target`、且你确认后才临时切宿主（15 分钟会话租约、本轮结束或 agent 释放自动回切、跨会话互斥）；手动模式只由设置页按钮改变指向，不会自动回切。目标判断由 agent 按 system prompt 做出，不是独立分类器。切换宿主会释放 VM provider、关闭窗口并按生命周期停止 VM；切回后首次 CUA 需按需重启 VM（窗口/分辨率随后恢复）。
- **尚未在真实 desktop 验证的部分**：auto 模式的 `turn/end`/`agent/disposed` 自动回切、15 分钟 TTL 回切、跨会话互斥（已实现但未真实触发）；0.2.4 guest 基本会话自动重启流程未触发；Win10 guest 完整 E2E、多副屏选择 UI、真实 npm 市场安装 UI 流程未实测。
- **功能边界**：不共享 host↔guest 剪贴板；不导入宿主浏览器 profile/cookie；不自动同步语言/输入法/区域格式；共享文件夹仅同步指定目录，只覆盖/复制不删除；guest 默认 host-only 无外网，必须显式开启 NAT/代理才能联网；VM 可视化是 VMConnect 可交互窗口（非只读预览），会抢占焦点，宿主截屏/录屏会包含 guest；guest 锁屏需手动解锁；UAC 安全桌面需通过可视化确认或显式关闭 UAC（重启 guest 生效）。更细项见下文「已知限制」。

## 0.2.11 更新

- **设置页顶部说明文案对齐三模式**：原「把自动电脑操作限定在 Hyper-V 虚拟机中：CUA 只能看到并操作 guest…宿主机不受影响」已过时；改为「默认把自动电脑操作放在独立的 Windows 10/11 Hyper-V 虚拟机中：CUA 在 VM 内独立操作、不打扰宿主；可在下方 CUA 模式选择 优先 VM CUA / 仅使用 VM CUA / 手动切换。切到宿主 CUA 时，CUA 会操作宿主桌面。」
- **更新设置界面截图**：重拍 `assets/screenshots/cua-vm-settings.png`（当前设置页顶部已就绪状态）并新增 `assets/screenshots/cua-vm-cua-modes.png`（CUA 模式三选项完整区域）；同步 `screenshots.json` 与 README 截图段。
- 无功能逻辑改动；版本 0.2.11。

## 0.2.10 更新

- **修正 CUA 模式/提示/文档中的能力描述**：此前把“读取文件、操作浏览器（Chrome/Excel）”等举例成宿主专属，容易低估 VM CUA。现明确：开启 VM 联网（NAT/代理）后可在 guest 浏览网页、下载；通过共享文件夹可读写 host↔guest 指定目录；文档/文件处理与 guest 内应用操作通常在 VM 内完成，不应因此切宿主。
- **仅以下宿主独有能力才需要宿主 CUA**：操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置（Hyper-V、宿主系统/代理设置等）、直接操作仅存在于宿主桌面的窗口或未共享到 guest 的宿主路径。仅 VM 模式的限制说明同步改为这些示例。
- 同步更新：三模式 UI 文案、动态 system prompt（auto/vm/manual）、`cua_target` 工具描述、README/docs。功能逻辑不变；版本 0.2.10。

## 0.2.9 更新

- **修复共享文件夹反馈显示错位**：共享文件夹启用/停用与「自动同步 host→guest」开关此前复用 `applyGuest`，反馈被写入 `guestFeedback`，错误显示在「guest 环境」卡片底部。现在这两个开关的反馈写入 `sharedFeedback`，显示在「共享文件夹（host ↔ guest）」卡片内；guest UAC/时区反馈仍在 guest 环境卡片。
- **设置页原「宿主 CUA 切换（实验性验证）」升级为正式「CUA 模式」设置区域**，提供三种模式（默认模式 1）：
  1. **优先 VM CUA，按会话需要自动切换（默认）**：绝大多数任务在隔离 VM 中完成（网页浏览/下载需开启 VM 联网；文档/文件处理可用 guest 应用或共享文件夹同步的 host↔guest 目录；guest 内应用照常）。仅当任务明确需要宿主独有能力时，agent 才会通过 `cua_target` 申请临时切到宿主 CUA（需用户确认）：例如操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置（Hyper-V、宿主系统/代理等），或必须直接操作仅存在于宿主桌面的窗口/未共享到 guest 的宿主路径；完成后可主动切回或本轮结束自动切回 VM。
  2. **仅使用 VM CUA**：任何 CUA 操作都只在隔离 VM 中执行，`cua_target(host)` 被拒绝，绝不切宿主。开启 VM 联网后网页浏览/下载仍可完成；共享文件夹可读写 host↔guest 指定目录；guest 内应用/文档处理照常。仅宿主独有能力会受限或无法完成：操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置（Hyper-V、宿主系统/代理等）、直接操作仅存在于宿主桌面的窗口或未共享到 guest 的宿主路径。
  3. **手动切换**：CUA 指向环境只由设置页的「切到宿主 CUA」/「切回 VM CUA」按钮改变；插件不会按任务自动切换、不会轮末回切、也没有租约超时自动回切；`cua_target` 不再改变目标。
- 模式选择持久化在状态目录 `cua-mode.json`（默认 `auto`）；切换模式时会先将 CUA 切回 VM 并清理任何自动租约/待确认占位。设置页手动按钮仅在「手动切换」模式下显示；`cua_target` 在仅 VM 模式拒绝 host、在手动模式不切换目标。
- API：新增 `set-cua-mode`（`mode: auto|vm|manual`）与 `manual-cua-target`（仅手动模式可用的 `target: host|vm`）；移除仅供 0.2.7 实验板块使用的 `host-proto` / `host-proto-session` / `host-proto-read` 调试 action。

## 0.2.8 更新

- **正式任务级宿主 CUA 自动切换（`cua_target` 工具）**：默认仍全部在隔离 VM 中运行；agent 根据当前用户任务按 system prompt 指引判断——仅当任务明确需要宿主独有能力（操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置，或必须直接操作仅存在于宿主桌面的窗口/未共享到 guest 的宿主路径）时，调用 `cua_target({ target:"host", reason })` 申请临时切换；普通网页浏览/下载、文档/文件处理与 guest 应用任务应留在 VM（配合 VM 联网/共享文件夹），不要切宿主。
- **用户确认**：`target:"host"` 会通过 DSH 用户问题/确认 UI 展示 `reason` 并让用户选择「允许临时切换到宿主 CUA」或「保持 VM CUA」；拒绝/跳过则不切换。
- **租约与自动回切**：宿主模式为会话级临时租约（15 分钟 TTL）；`session/event` 的 `turn/end` 或会话 agent 被释放时自动切回 VM；也可在宿主工作完成后立即调用 `cua_target({ target:"vm" })` 主动切回。
- **跨会话互斥**：同一时间只允许一个会话持有宿主租约；其他会话请求 host 或试图切回会被拒绝并返回持有者提示。
- 正式流程由 agent 调用 `cua_target`，不依赖用户设置开关。（0.2.9 起设置页提供正式「CUA 模式」设置：优先 VM 自动切换 / 仅 VM / 手动切换。）

## 0.2.7 更新

- **设置页新增「宿主 CUA 切换（实验性验证）」卡片（0.2.9 起改造为正式「CUA 模式」设置区域）**：显示当前 CUA 目标（VM `cua-vm` / 宿主 `cua-windows`）、VM/宿主 provider 安装状态与宿主 cua-windows 可用性；提供「切到宿主 CUA」「切回 VM CUA」按钮，显示切换进度（首次宿主挂载可能约 60 秒）、耗时与失败原因。
- 用途：在真实 DSH Desktop 会话中验证宿主 CUA 热切换、首次挂载耗时及切回 VM 后 CUA 恢复；**仍是实验性调试入口，不是正式的任务级自动切换**。切到宿主后 `cua_run_code` 会操作宿主桌面；完成验证请立即切回 VM。切换会释放并重装 VM provider，可能关闭 VM 窗口并按生命周期设置关闭 VM。

## 0.2.6 更新

- **修复 0.2.3 起 CUA 请求被 stdin activity 监听吞掉导致 `NATIVE_EOF`**：0.2.3 在 `SshChannel` 构造时就 `this.stdin.on('data', onActivity)`，使 `stdin` 立即进入 flowing 模式；而 `this.stdin.pipe(child.stdin)` 要等异步 `lifecycle.ensureReady()` 完成后才建立，DSH 在该窗口期写入的 CUA 请求（如 `getCapabilities`/`listApps`）被 data 监听消费、未送到 guest helper。helper 只收到 hello、等待请求约 30–60 秒后关闭连接，于是宿主报 `NATIVE_EOF: Native connection ended; acquire fresh application handles`。现在 activity 监听改到 `this.stdin.pipe(child.stdin)` 之后才挂载；pipe 前的请求由 PassThrough 缓冲不丢失。
- 该问题与 guest agent 无关（A/B 回退旧版单 helper agent 仍复现）；0.2.4 的自动重启和 0.2.5 的显示修复保持不变。

## 0.2.5 更新

- **副屏自动分辨率按 DPI 缩放计算**：`cua-vm-window.ps1 -Action monitors` 现在输出每块屏的物理 DPI/scale；「自动（跟随窗口模式）」在适配副屏时按**逻辑像素**（物理 bounds ÷ 宿主缩放，再扣除窗口边框/标题栏余量）选择 guest 模式。当前副屏 3120×2080 @200% → 逻辑 1560×1040 → 自动选 **1440×900**（原 2560×1600 会被 VMConnect 以 2× 渲染成约 5130×3200，窗口超出副屏、看不全桌面）。
- **分辨率变更后重新应用窗口布局**：VMConnect 会在 guest 分辨率变化后自动调整自己的窗口尺寸。现在设置保存流程在 `applyGuestDisplay` 完成后再次调用 `ensureVisible({reposition:true})` 重新定位目标矩形；`onReady` 顺序也改为「窗口/基本会话 → guest 分辨率 → 如分辨率变化则重定位」，修复从副屏切回右下角时窗口被自动放大、跨到主屏/副屏边界的问题。
- 说明：固定角落模式的自动分辨率仍为 1920×1080；窗口最终按所选模式（右下角/左下角/副屏）定位。

## 0.2.4 更新

- **修复 VM 可视化首个开关被静默拦截的设计缺陷**：开启「VM 可视化」时如 guest 基本会话设置需要写入并重启 guest，插件现在会自动重启 guest 一次（约 20–40 秒，期间 CUA 会中断），等待 VM/SSH/guest agent 就绪后自动打开 VMConnect 窗口；设置页会显示进度和失败原因，不再只写日志、却提示“设置已应用”。
- **基本会话查询边界**：`ensureBasicSession` 改用明确的 guest 状态探针区分 `VALUE=1` / `VALUE=0` / `MISSING` 与 SSH 查询失败；查询失败时不再误写注册表/伪造 pending marker。
- **onReady 时序**：窗口与基本会话准备在 CUA 通道建立前完成（如需自动重启 guest 也在此阶段）；0.2.5 起 guest 分辨率应用与必要的窗口重定位也在 CUA 通道前完成，仅自动共享同步后台执行。
- 说明：自动重启仅在用户开启/修改 VM 可视化且确实需要 guest 重启时触发；若 VM 当时未运行，则在下次启动 VM 的 onReady 阶段执行同一流程。

## 0.2.3 更新

- **能力配置项**：guest 分辨率自动跟随/手动覆盖、联网代理（直连/宿主代理/自定义）、guest 环境（关闭 UAC 开关、时区跟随/自定义）、共享文件夹（SSH 双向同步，默认关闭）、VM 生命周期设置、doctor 资源告警；详见下文。
- **guest agent 多客户端修复**：`dsh-cua-windows.exe` 为每用户会话单实例，helper 是共享的；`guest/agent.mjs` 改为客户端引用计数，只有最后一个客户端退出才发送 close/关闭 helper，避免一个客户端退出踢断其他客户端（如真实 desktop 与测试 host 同时使用）。
- **显示/CUA 解耦（0.2.4 已调整）**：0.2.3 曾把 `onReady` 中的窗口显示、guest 分辨率与自动共享同步全部改为后台；0.2.4 调整为窗口/基本会话准备先于 CUA 通道完成，仅 guest 分辨率与共享同步后台执行。
- **实验性宿主切换调试接口（0.2.3 引入，0.2.9 已移除）**：`host-proto` / `host-proto-session` / `host-proto-read` 调试 action 已删除；由正式「CUA 模式」设置（自动/仅 VM/手动）与 `cua_target` 工具取代。
- 说明：`guest/agent.mjs` 需更新到 guest `C:\cua-vm\agent.mjs` 并重启 `DSH-CUA-VM-Agent` 才会生效（当前测试 VM 已更新）。

## 特性

- **默认在隔离 VM 中运行 CUA**：共享 DSH 的 `cua` / `cua_run_code`、工具审批、应用授权与截图机制；默认（auto 优先 VM / 仅 VM）`listApps`、窗口、UIA、输入和剪贴板针对 guest。只有在 auto 模式下经用户确认的临时宿主任务，或用户在手动模式点击「切到宿主 CUA」后，才改由宿主 `cua-windows` 提供 CUA。
- **CUA 模式（设置页）**：`优先 VM CUA，按会话需要自动切换`（默认）／`仅使用 VM CUA`／`手动切换`，见下节。
- **任务级宿主切换（`cua_target`）**：仅宿主独有能力可申请切宿主；用户确认后临时切换；15 分钟会话租约、本轮结束或 agent 释放自动回切、跨会话互斥；也可主动切回 VM。
- **静默门控**：执行条件不满足（VM 未配置、Hyper-V 不可用等）时，不挂载 CUA 工具、不弹窗、不改动宿主界面，也不会静默回退/切换到宿主 CUA；条件补齐后自动挂载。
- **VM 自动启停**：首次 CUA 请求时按需启动 VM 并等待 SSH + guest agent；`shutdownOnDisable` 在插件释放时优雅关机。
- **设置页**：「设置 → CUA 虚拟机」显示状态，并可一键创建「配置 CUA 虚拟机」会话完成体检/配置。
- **可选的宿主可见窗口**（默认关闭）：设置页打开「VM 可视化」后，在宿主桌面显示 VMConnect 基本会话窗口；支持右下角/左下角固定规格或适配副屏，详见下文。
- **可逆卸载**：禁用 `cua-windows` 等内置插件的规则写在插件自己的 bundle patch 中；卸载 bundle 后宿主 CUA 自动恢复，无需手工改回配置。

## CUA 模式与任务级宿主切换（0.2.9+）

设置页「设置 → CUA 虚拟机 → CUA 模式」提供三种模式（持久化到 `$DSH_HOME\cua-vm\cua-mode.json`，默认 `auto`）：

| 模式 | 值 | 行为 |
|---|---|---|
| **优先 VM CUA，按会话需要自动切换（默认）** | `auto` | 绝大多数任务在隔离 VM 中完成（网页浏览/下载需开启 VM 联网；文件可用共享文件夹同步 host↔guest 指定目录；guest 内应用/文档处理照常）。仅当任务明确需要宿主独有能力时，agent 才调用 `cua_target({ target: "host", reason })` 申请：DSH 弹出确认，用户选择「允许临时切换到宿主 CUA」后才临时切到宿主 `cua-windows`；15 分钟租约，本轮 `turn/end` 或 `agent/disposed` 自动切回 VM；可调用 `cua_target({ target: "vm" })` 主动切回；同一时间只允许一个会话持有宿主租约。 |
| **仅使用 VM CUA** | `vm` | 任何 CUA 操作都只在隔离 VM 中进行，`cua_target(host)` 被拒绝，绝不切宿主。开启 VM 联网后网页浏览/下载仍可完成；共享文件夹可读写 host↔guest 指定目录；guest 内应用/文档处理照常。只有宿主独有能力会受限或无法完成。 |
| **手动切换** | `manual` | CUA 指向的环境只由设置页「切到宿主 CUA」/「切回 VM CUA」按钮改变；插件不会按任务、轮末或超时自动切换，`cua_target` 不改变目标。手动按钮仅在此模式下显示。 |

**宿主独有能力**（只有这些场景需要宿主 CUA）：操作宿主 DSH 客户端本身、在宿主 DSH 安装/更新/调试插件、修改宿主侧配置（Hyper-V、宿主系统/代理设置等）、直接操作仅存在于宿主桌面的窗口或未共享到 guest 的宿主路径。

**不需要宿主、应留在 VM 的常见任务**：网页浏览/下载（开启 VM 联网或 guest 代理后）、文档/文件处理、guest 内应用操作，以及通过共享文件夹同步 host↔guest 指定目录的文件读写。不要因为“要读文件/操作浏览器”就切宿主。

切换模式时会先把 CUA 切回 VM 并清理任何自动租约/待确认占位。更细节的配置与验证记录见 [`docs/SETUP.zh.md`](docs/SETUP.zh.md)。

## 架构

```
Host (DSH)
  index.mjs (provider)  ── installCua() ── shared CUA tools / approvals
        │  ├─ cua-vm provider（VM 后端，默认）── SSH stdio (SshChannel)
        │  ├─ cua_target 工具 + CUA 模式（auto / vm / manual）+ 用户确认/租约/自动回切
        │  └─ cua-windows provider（宿主后端，仅 auto 确认后或 manual 手动切换）
  api.mjs  ── /api/cua-vm + one-click setup session + set-cua-mode / manual-cua-target
  client.js ── 设置 → CUA 虚拟机（CUA 模式、手动切换、显示、网络、共享文件夹…）
        │
        ▼  ssh.exe  →  guest  bridge.mjs  →  named pipe
Guest Windows 10 2004+ / Windows 11 VM (interactive session)
  agent.mjs  ── dsh-cua-windows.exe --serve (single helper service；客户端引用计数)
```

- `index.mjs`：注入始终可用的基础服务；在 `ui-cua` 开启时通过可选注入取得 `computerUse`/`cuaEnabled`，门控通过后调用 `installCua`。
- `api.mjs`：始终加载的设置页 API 与一键配置会话入口（不依赖 CUA 开关）。
- `client.js`：注册「设置 → CUA 虚拟机」页面（CUA 模式、手动切换等）。
- `lib/cua-mode.mjs`：CUA 模式常量与 `cua-mode.json` 持久化。
- `lib/ssh-channel.mjs`：自定义 `NativeChannel`，把原生 JSONL 请求经 SSH → guest bridge → agent → helper 透传。
- `lib/lifecycle.mjs`：Hyper-V 状态、按需 `Start-VM`、等待 SSH/agent、优雅关机。
- `lib/display.mjs` + `scripts/cua-vm-window.ps1`：可选的 VMConnect 基本会话窗口与显示器枚举/定位。
- `guest/`：guest 交互式会话中的 agent、SSH 桥、登录启动脚本。
- `docs/SETUP.zh.md`：一键配置会话使用的配置指南；`scripts/cua-vm-doctor.ps1` 只读体检脚本。

## 前置条件

插件**不会**自动下载 Windows ISO 或从零执行无人值守安装（当前版本范围外）。需要一台已准备好的 guest：

- Host：Windows 11 x64（DSH Desktop 官方支持、已实测）；Windows 10 2004+ x64 为 best-effort（host 侧只用 Hyper-V/OpenSSH/PowerShell/Win32，未在 Win10 host 实测）。已启用 Hyper-V；DSH 进程有管理员权限（启动 VM、读取 Hyper-V 状态）。
- VM：默认名称 `DSH-CUA-PoC`（Gen2、vTPM、Secure Boot、建议 4 vCPU / 3–8 GB 动态内存）；可重启，无需开机即用。
- 网络：专用 Hyper-V Internal vSwitch（默认 `DSH-CUA-Internal`）；host `192.168.250.1/24`，guest 静态 `192.168.250.10/24`；**默认 host-only、无网关无外网**；设置页可选开启「允许 VM 访问互联网（NAT）」开关；不共享剪贴板/磁盘/USB/音频。
- Guest：**Windows 10 2004 及以上（build 19041+）或 Windows 11 x64**；本地用户 `cua` 自动登录到桌面且不自动锁屏；已安装 OpenSSH Server（只允许 host key / host IP）；`C:\cua-vm\` 下准备好 Node、与宿主同版本的 `dsh-cua-windows` helper 及本插件 `guest/` 文件；计划任务在 `cua` 登录时启动隐藏 agent。
- Host 密钥：`$DSH_HOME\cua-vm\ssh\id_ed25519` 与 `known_hosts`（默认路径，可由配置覆盖）。

详细步骤、缺失项处理与边界见 [`docs/SETUP.zh.md`](docs/SETUP.zh.md)。一键配置会话会运行 `scripts/cua-vm-doctor.ps1` 体检并只修缺失项；管理员权限、重启、Windows ISO/授权、guest 锁屏仍需要用户决定。

### Windows 10 兼容说明

- DSH 原生 `dsh-cua-windows.exe` helper 内置的门槛是 **Windows 10 build 19041（2004）或更高**；本插件不调用 Win11 专属 API，SSH/agent/bridge 均为通用 Node/PowerShell。
- Win10 guest 使用同一套配置（OpenSSH Server、自动登录、计划任务、`C:\cua-vm\`）；建议 Node 22 LTS 或 24 x64。Windows 10 1809/1909 不满足 build 门槛。
- host 同样没有 Win11 专属调用；`cua-vm-doctor.ps1` 对 host Windows 10 19041+ 给 warning 而不是 error。DSH Desktop 官方支持声明仍是 Windows 11 x64，Win10 host 仅为 best-effort、未实测。
- `cua-vm-doctor.ps1` 现已检查 `guest.windowsBuild`（<19041 报错）与 `guest.basicSession`（仅 VM 可视化需要，缺失为 warning）。
- DSH 官方支持声明目前写的是 Windows 11 x64；**本版已在 Win11 guest 完成 E2E；Win10 guest 尚未在本机做完整实机验证**，首次在 Win10 上使用请先运行 doctor 并做一次截图/输入冒烟测试。

## 安装

通过 DSH 的插件管理器安装 `dsh-cua-vm`（npm 包）。

插件的 `package.json` 声明了 `dsh.bundle.patch`（`cordis.patch.yml`）。安装为 profile bundle 后，加载时会：

- 禁用 `cua-windows`、`frame-forwarding`、`app-cast`、`cua-animations`；
- 挂载 `cua-vm` provider 与始终加载的 `cua-vm-api` 设置 API。

**不需要手动切换 profile 或编辑 `cordis.patch.yml`**。在支持的版本上 bundle 改变会热加载（本机 DSH 0.16.0 实测）；若未立即生效，按 DSH 的插件安装提示重启一次。

## 设置与一键配置

安装后，在「设置 → CUA 虚拟机」：

- 查看状态（已就绪 / VM 关机可按需启动 / 等待 guest / 未配置 / 不可用）、VM 状态、SSH、guest agent、CUA provider 是否已挂载；
- **前置条件**：必须先在 DSH 的「插件 → 内置插件配置」开启「自动电脑操作」。未开启时本页徽标显示「未启用（需开启「自动电脑操作」）」并有醒目告警，CUA 工具不会挂载；**VM 就绪不等于 CUA 可用**。开启后本页自动复检并挂载。
- 「刷新状态」：重新执行一次完整的门控检查 / VM 状态 / guest 在线检测（设置页也会每 15 秒自动复检）；
- **「一键配置 CUA 虚拟机」**：新建并打开标题为「配置 CUA 虚拟机」的会话，自动发送配置指南与只读体检命令，由该会话运行体检、写 `setup-report.md`，并只补齐缺失项。配置完成后设置页最多十几秒复检并自动挂载 provider。
- 当 VM 已配置完成且「自动电脑操作」已开启时，一键配置按钮**置灰并显示「VM 环境已就绪」**，不可点击；若 VM 已就绪但前置开关关闭，按钮显示「VM 已就绪（待开启自动电脑操作）」并保持置灰，顶部告警提示去插件页开启。环境变化后可用「刷新状态」重新检测（或等待 15 秒自动复检）。只有未配置、不可用或 guest agent 尚不可达时才可重新运行一键配置。
- **VM 联网（NAT 外网，默认关闭）**：设置页开关直接生效。打开「允许 VM 访问互联网（NAT）」会立即在宿主创建 WinNAT `DSH-CUA-NAT`（192.168.250.0/24），并给 guest 配置默认网关 `192.168.250.1` 与 DNS `223.5.5.5` / `1.1.1.1`，随后做 HTTPS 连通性验证；关闭立即移除 NAT 并清除 guest 网关/DNS，恢复 host-only。启用后一键配置会带上联网体检（`-Internet`）并在缺失时幂等修复；关闭时保持 host-only。
- **联网方式**：直连 NAT（默认）/ 跟随 host 系统代理 / 自定义 `host:port`。跟随 host 代理时，若代理监听在宿主回环地址（当前为 `127.0.0.1:4780`），宿主会创建仅供 guest 访问的转发 `192.168.250.1:47800`，并在 guest 设置 WinINET 代理；关闭联网时一起撤销。
- **guest 分辨率**：默认「自动（跟随窗口模式）」；适配副屏时按副屏**逻辑像素（物理尺寸 ÷ 宿主 DPI 缩放）**自动选最接近的可用模式（当前副屏 3120×2080 @200% → 逻辑 1560×1040 → 1440×900），固定角落/窗口关闭时默认 1920×1080；也可手动选 1600×900 / 1920×1080 / 2560×1600。设置立即在 guest 的交互 console 会话生效。
- **guest 环境**：可关闭 guest UAC（默认关闭；仅把 `EnableLUA` 设为 0，**重启 guest 后生效**；开启后 CUA 可操作提权流程，但 guest 内管理员应用可静默提权）；guest 时区可跟随 host 或填写 Windows 时区 ID（`tzutil` 立即生效）。
- **共享文件夹（默认关闭）**：host `$DSH_HOME\cua-vm\shared` ↔ guest `C:\cua-vm\shared`；通过 SSH/SCP 双向同步，提供「同步到 guest」「从 guest 取回」按钮；可勾选 CUA 通道就绪时自动同步 host→guest。不使用 SMB，不暴露其他 host 文件。
- **VM 生命周期**：设置页可调空闲自动关机（不自动 / 15 / 30 / 60 分钟）、首次 CUA 调用自动启动、停用/卸载插件时关闭 VM；改动即时生效并保存到 `guest.json`，优先于 profile 配置。

该会话使用 host 终端/文件工具，不使用 CUA。不是全程无人值守：管理员/UAC、重启、ISO/授权、guest 锁屏都需要用户确认。

## VM 联网（NAT，默认关闭）

- 默认关闭：guest 只在 `192.168.250.0/24` 内网，无默认网关、无 DNS、无法访问公网。
- 需要网页操作时，在「设置 → CUA 虚拟机 → VM 联网（NAT 外网）」打开开关；开关立即调用 `scripts/cua-vm-network.ps1 -Action enable`，无需再点一键配置：
  - 宿主创建 WinNAT（默认名 `DSH-CUA-NAT`、前缀 `192.168.250.0/24`；需要管理员权限）；
  - guest 设置默认网关 `192.168.250.1`、DNS `223.5.5.5,1.1.1.1`；
  - guest 请求 HTTPS 测试页，成功才把开关保存为开启。
- 关闭开关立即执行 `-Action disable`：移除 WinNAT、清除 guest 默认网关/DNS，恢复 host-only。VM 处于 Off 时拒绝开启并提示先启动 VM；关闭时仍会移除宿主 NAT（guest 配置在下次启动后可视需要重试）。
- 一键配置会话在开关开启时运行 `cua-vm-doctor.ps1 -Internet`，检查 `host.networkNat`、`guest.defaultGateway`、`guest.dns`、`guest.internet`；缺失时按指南调用幂等 enable 修复。
- **安全影响**：开启联网后 guest 获得公网出站能力，原 host-only 网络隔离被削弱；DNS 使用公共解析。请只在需要网页操作时开启，用完后关闭。默认仍为关闭。

### 联网方式与代理

联网卡片中可选择「联网方式」并点「应用联网方式」：

| 方式 | 行为 |
|---|---|
| 直连 NAT（默认） | guest 直接走宿主 WinNAT，不设置 guest 系统代理 |
| 跟随 host 系统代理 | 读取 host 当前 WinINET `ProxyEnable/ProxyServer`；若为 `127.0.0.1:<port>` 等回环地址，宿主通过 `netsh interface portproxy` 在 `192.168.250.1:47800` 转发到该回环端口，并加只允许 guest IP 的防火墙规则；guest 设置 WinINET 代理 `192.168.250.1:47800`、绕过 `192.168.250.*`。关闭联网时删除 portproxy/防火墙规则并清除 guest 代理 |
| 自定义代理 | guest 直接使用填写的 `host:port`；不自动做宿主转发，需保证该代理对 guest 可达 |

代理仅在打开联网总开关后生效；修改代理模式会按当前总开关状态重新应用（关闭状态时只保存，不创建 NAT/转发）。当前宿主系统代理为 `127.0.0.1:4780` 时已实测跟随模式 `https://www.baidu.com/` 返回 200；若 host 代理需要认证或自定义证书，仍受代理自身限制。

### guest 分辨率与 VM 视频模式

- 默认「自动（跟随窗口模式）」：窗口模式为适配副屏且窗口可见时，按所选副屏的**逻辑尺寸**（物理 bounds ÷ 宿主 DPI scale，再扣除约 16×64 逻辑像素的窗口 chrome 余量）选择不超过该尺寸、宽高比最接近的 guest 模式（当前副屏 3120×2080 @200% → 逻辑 1560×1040 → 可用区约 1544×976 → 选 1440×900）；固定角落或窗口关闭时使用 1920×1080（16:9）。手工选择后会覆盖自动结果（手动选超过副屏逻辑尺寸的模式仍可能导致窗口超出屏幕）。
- VMConnect 会在 guest 分辨率变化后自动调整窗口尺寸；插件在分辨率应用完成后重新应用目标窗口矩形，避免窗口跨屏或撑出副屏。
- 分辨率切换通过**一次性交互式计划任务**在 guest 的 `cua` console 会话执行 `ChangeDisplaySettingsEx`（SSH 会话的 `WinDisc 1024×768` 是非交互桩显示，不代表 CUA 实际桌面）；SSH 状态读取 `Win32_VideoController` 的真实分辨率。实测 1600×900、1920×1080、2560×1600 在线切换成功，持久化。
- **前提**：guest 视频模式需允许目标分辨率。若目标模式不可用，先关闭 VM，在管理员 PowerShell 执行：
  ```powershell
  Set-VMVideo -VMName "DSH-CUA-PoC" -ResolutionType Maximum -HorizontalResolution 2560 -VerticalResolution 1600
  ```
  再启动 VM。当前测试 VM 已设置为此模式（`Get-VMVideo` 可查）。
- VM Off 时修改分辨率会保存设置并提示失败，待 VM 就绪/下次 CUA 通道建立时重试；`doctor -GuestResolution "1920x1080"` 会校验。

## guest 环境、共享文件夹与生命周期

### guest UAC（默认关闭此功能 = UAC 保持开启）

- 设置页「关闭 guest UAC（允许管理员进程静默提权）」默认关闭。关闭时：UAC 安全桌面上的提权提示 CUA 无法操作，需要你通过「VM 可视化」窗口人工确认，或避免触发 UAC。
- 开启后：仅把 guest 注册表 `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System\EnableLUA` 设为 0；**必须重启 guest 才生效**。重启后 guest 内管理员应用不再弹 UAC，任何已授权应用可静默提权；只应在隔离 VM 场景按需开启，用完可关闭并重启恢复。插件不会自动重启 guest。
- 一键配置在开关开启时带 `-ExpectUacOff` 运行 doctor；发现 `EnableLUA=1` 会在报告指出需重启 guest（重启前需用户同意）。

### guest 时区与语言

- guest 时区可选「跟随 host 时区」或「自定义时区」（填 Windows 时区 ID，如 `China Standard Time`、`UTC`、`Tokyo Standard Time`）；通过 `tzutil /s` 立即生效。语言、输入法、区域格式不自动修改，需在 guest 内手动设置。

### 共享文件夹（默认关闭）

- 打开设置页「启用共享文件夹」后：host 目录 `$DSH_HOME\cua-vm\shared`、guest 目录 `C:\cua-vm\shared`。
- 「同步到 guest」把 host 目录打包为 zip，经 SCP 上传到 guest 并解压覆盖；「从 guest 取回」反向打包下载并解压到 host 目录。只复制/覆盖文件，不同步删除；仅操作该目录，不暴露 host 其他文件或磁盘。
- 可勾选「每次 CUA 通道就绪时自动同步 host→guest」；当前实现是在 provider `onReady`/新 CUA 通道建立时触发，不是每次模拟输入前都同步；同步是异步的，重要文件请先点「同步到 guest」并等成功提示。
- 不使用 SMB、不需要账号密码；依赖已有 SSH key 与 `scp.exe`。VM Off 时同步会返回错误。

### VM 生命周期

- 空闲自动关机：`不自动关机（默认）` / `15 分钟` / `30 分钟` / `1 小时`；仅在没有 CUA 通道打开时按 `lastActivity` 判断。
- 「首次 CUA 调用自动启动 VM」与「停用/卸载插件时关闭 VM」：默认均开启。设置页更改即时更新当前 lifecycle 并保存到 `$DSH_HOME\cua-vm\guest.json`，优先于 profile 配置。
- 注意：profile 配置（如 `cordis.patch.yml` 的 `idleShutdownMinutes: 15`）在用户未于设置页修改并保存前仍会生效；若 VM 反复在空闲后被关机，可在设置页设为「不自动关机」并保存。

### 体检与资源告警

- `cua-vm-doctor.ps1` 新增 `-GuestResolution "WxH"`、`-ExpectUacOff` 参数；分别在 VM Running 时检查 `guest.resolution`、`guest.uac`。`vm.resources` 为 warning 级：检查 vCPU、启动/最大内存、VHDX 容量及 guest C: 剩余空间（<4 vCPU、<4 GB 启动内存或 guest 剩余 <10 GB 时告警，不阻塞 ready）。
- 资源只能由 Hyper-V 调整，插件不自动修改现有 VM 的 CPU/内存/磁盘；一键配置在存在 guest 分辨率/UAC 目标时会给出体检与修复命令。

### 未纳入/有意边界（仅文档）

- **保持唤醒/不锁屏/不休眠**：本次不做；当前 AC 策略已不关屏/不休眠，DC 策略仍可能关屏/睡眠；VM 无人在座位前，请避免依赖屏保/锁屏策略，必要时在 guest 内自行调整。
- **host 浏览器 Profile 导入**：不做；guest 浏览器 profile 自身持久化，在 guest 内登录一次即可保留；不搬运 host 的 cookie/密码/扩展。
- **host↔guest 剪贴板共享**：不做；guest 内复制粘贴与 CUA `paste(text)` 正常，host 与 guest 剪贴板隔离。跨机文字请发到对话或通过共享文件传递。
- **语言/输入法/区域格式**：不自动同步；在 guest 内手动设置。
- **宿主应用/宿主文件**：默认（auto 优先 VM / 仅 VM）CUA 只操作 guest，host 文件通过共享文件夹显式交换；只有 auto 模式下经用户确认的临时任务或手动模式切换宿主后，CUA 才可操作宿主桌面应用/文件。
- `frame-forwarding` / `app-cast` / `cua-animations` 为宿主屏幕预览功能，插件禁用；用「VM 可视化」窗口查看 guest。

## VM 可视化（宿主窗口，默认关闭）

在「设置 → CUA 虚拟机」的 **VM 可视化（宿主桌面窗口）** 区打开「在宿主桌面显示 VM 窗口」，选择显式模式：

| 模式 | 说明 |
|---|---|
| 适配副屏 | 检测到 2 块及以上显示器时优先展示并推荐；窗口铺满所选副屏。多块副屏时可选默认适配的副屏。 |
| 固定在右下角 | 放在主屏工作区（扣除任务栏）右下角；窗口规格：小 480×270 / 中 640×360 / 大 800×450。 |
| 固定在左下角 | 放在主屏工作区左下角；同样 3 种窗口规格。 |

- 默认关闭；关闭时宿主桌面没有任何 VM 窗口，行为与之前一致。
- 窗口是 **VMConnect 基本会话**，显示的是 guest agent/helper 所在的同一个 console 会话。开启可视化时若 guest 的 `DisableEnhancedSessionConsoleConnection` 尚未生效，插件会在 guest 写入该设置并**自动重启 guest 一次**（等待就绪后自动打开窗口；期间 CUA 会中断约 20–40 秒）。若自动重启失败，设置页会显示失败原因，可按下方“需要重启 guest”提示手动处理。
- 窗口可交互：会短暂抢一次焦点；在窗口中点击/输入会影响 guest，与 CUA 互相干扰。窗口默认置顶，可在配置中关闭 `alwaysOnTop`。
- 窗口会被用户拖动；**手动调整的窗口位置会保留**：新会话或后续 CUA 调用不会重置已有窗口；只有首次打开、修改显示设置（模式/规格/副屏）、窗口被关闭后重开，才会按配置定位。VM 闲置关机/插件释放时窗口自动关闭；点击窗口关闭按钮后，下一次 CUA 操作会自动重新打开它（复用同一会话也可以）。
- 仅显示 guest 桌面，不改变 CUA 的隔离范围；但宿主的截屏/录屏/共享屏幕会包含 guest 画面。如果只需要「看」而不需要人工操作，只读预览模式尚未实现。

## 门控与生命周期

- **静默**：`ui-cua` 关闭，或 VM 不存在/Hyper-V 不可访问时，不挂载 CUA 工具、不弹窗、不报会话错误、不静默回退/切换到宿主 CUA。provider 每 15 秒复检；VM 补齐后自动挂载。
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
    display:
      visible: false
      mode: bottom-right      # bottom-right | bottom-left | secondary
      size: medium            # small 480×270 | medium 640×360 | large 800×450（仅角落模式）
      secondaryScreen: null   # 多副屏时填屏幕上显示的 id，例如 DISPLAY1；null = 第一块副屏
      margin: 16
      alwaysOnTop: true
```

`display.*` 的 profile 配置是初始回退值；**设置页保存的 `$DSH_HOME\cua-vm\display.json` 优先于 profile 配置**。设置页修改会立即应用到当前 provider，无需重启。`ui-cua` 的现有开关（`enabled` / `blockSystemInput` / preview 等）仍由 DSH 自动电脑操作设置管理；插件不覆盖这些偏好。

## 安全说明

- 默认（auto 优先 VM / 仅 VM）CUA 的目标仅为 guest，host 的窗口、鼠标、键盘、剪贴板不参与 CUA；只有 auto 模式经 `cua_target` 用户确认，或手动模式由用户点击「切到宿主 CUA」后，CUA 才临时改为操作宿主桌面，并在自动模式租约到期/轮末或用户手动切回后回到 guest。不会静默切换宿主。
- Guest 网络默认为 host-only 内部网段，不提供外网；只有用户在设置页明确打开「允许 VM 访问互联网（NAT）」开关后才会创建宿主 WinNAT 并配置 guest 网关/DNS；关闭开关即恢复 host-only。SSH 仅使用 ed25519 key，`known_hosts` 严格校验；不启用 VM 增强会话/剪贴板共享/RDP。
- 可选的 guest 代理模式会在宿主创建仅 guest 可访问的 portproxy/防火墙规则；共享文件夹只同步一个明确目录；关闭 guest UAC 会允许 guest 内管理员应用静默提权——这些都需要显式开关，默认关闭。
- VM 可视化窗口默认关闭；开启后 guest 画面会出现在宿主桌面（截屏/共享会暴露），VMConnect 窗口可交互，且首次显示会抢占一次焦点。
- 需要管理员权限的操作（Hyper-V 启停、配置引导中的部分步骤）会明确说明；不会静默重启、下载 ISO 或扩大权限。
- 插件不会修改 DSH 安装包 `app.asar`；运行时从 DSH 安装资源动态加载 `dsh-cua` 模块与 `dsh-cua-windows` helper。

## 已知限制

- 不包含从零安装 Windows 10/11 guest 的全自动流程；只支持已按前置条件准备的 VM。
- Windows 10 guest 兼容性基于 helper 的 build 19041+ 门槛与通用 SSH/Node 路径；本版未做 Win10 实机 E2E，DSH 官方支持声明仍为 Windows 11 x64。
- VM 可视化为 VMConnect 可交互窗口，不是只读预览；窗口位置按宿主显示器物理像素计算，混合 DPI/多副屏环境可能需要调整规格。
- 本机验证环境为 1 个主屏 + 1 个副屏（混合 DPI）；「多块副屏时选择默认适配副屏」的选择框与单屏回退提示已实现，但未在 >1 块副屏 / 仅单屏的机器上实机点验。
- 未实测通过 npm 市场安装的完整 UI 流程；本地 bundle 安装与热加载已验证。
- 没有额外的 guest 焦点 helper；`FOREGROUND_DENIED` 等由 guest 桌面/策略导致的错误会按原样返回。
- Guest 锁屏后不会自动解锁；此时 CUA 返回 `SESSION_LOCKED`。
- `idleShutdownMinutes` 仅在无打开的 CUA channel 时生效，见上。
- **宿主切换相关**：任务级宿主切换的判断由 agent 依据 system prompt 与 `cua_target` 工具描述完成（不是独立分类器），且 `target:"host"` 始终需要用户确认；只有宿主独有能力才应申请（见上节）。切换会先释放 VM provider、关闭 VM 窗口并按生命周期设置停止 VM，因此宿主任务结束后首次回到 VM 需要按需重新启动（实测切回 provider 约 0.85 秒，guest/窗口恢复数秒到十余秒）。
- **尚未在真实 desktop 多会话/轮末场景实测的部分**：auto 模式的 `turn/end`/`agent/disposed` 自动回切、15 分钟 TTL 到期回切、跨会话互斥拒绝（实现已具备；0.2.8 只实测了用户确认→切宿主→显式切回→拒绝确认；0.2.9 实测了仅 VM 拒绝、手动切宿主/切回与轮末不自动回切）。
- 已在 DSH 0.16.0（Windows 11 host）+ Windows 11 guest 上验证：真实 CUA 启动 ISE / 截图 / typeText、静默门控、自动启停、一键配置会话、卸载后宿主 CUA 恢复、重装后 VM CUA 恢复；VM 可视化的右下角/左下角三种规格与副屏适配窗口定位；0.2.8 的 `cua_target` 确认/租约/显式切回/拒绝路径，以及 0.2.9/0.2.10 的三模式（auto / 仅 VM / 手动）与共享文件夹反馈修复。更详细的验证与开发记录不在 npm 包内，保留在项目交付记录中。

## 截图

以下截图来自 DSH 0.16.0 的真实测试环境。

「设置 → CUA 虚拟机」状态页（顶部说明已对齐三模式；0.2.11 实拍）：

![设置 → CUA 虚拟机](assets/screenshots/cua-vm-settings.png)

设置页的「CUA 模式」区域（优先 VM CUA 按需自动切换 / 仅使用 VM CUA / 手动切换）：

![CUA 模式设置](assets/screenshots/cua-vm-cua-modes.png)

CUA 在 guest 内独立操作（默认不打扰宿主使用）：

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
