# deepseek-harness-win7 — DeepSeek Harness 的 Windows 7 兼容补丁项目

> [English](./README.md) | **简体中文**

这是一个参照 [`kimi-code-win7`](https://github.com/yuunnn-w/kimi-code-win7) 模式与许可证构建的 **补丁项目（patch project）**，目标是让 [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) 在**裸装 Windows 7 SP1 x64** 上安装并运行。许可证与 `kimi-code-win7` 完全相同：**MITNC-1.0**（`MIT + NO CLAUDE`，SPDX `LicenseRef-MITNC-1.0`，全文见 [`LICENSE`](./LICENSE)；版权归属与第三方许可见 [`NOTICE`](./NOTICE) 和 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)）。

它**不是把上游源码整个 fork 进仓库**的项目：构建时由「精确 pin 的上游提交 + 增量 `overlay/` 文件 + 按顺序 `git am` 的 `patches/` 补丁序列」确定性地重建工作树，再对打包内二进制做 PE 导入/加载器兼容改写，最终生成内置全部运行环境的 per-user Windows 安装包。

当前上游 pin（`upstream.json`）：`master` 分支提交 **`a27af8b2726eccfcbdbffc1c79b5100248bb81bc`**（上游包版本 `0.4.0-rc.1`，对应 tag `dsh-v0.4.0-rc.1`），内嵌 Electron **`44.11.5`**（内置 Node **`24.22.3`**）。

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](./LICENSE)
[![Release](https://img.shields.io/github/v/release/yuunnn-w/deepseek-harness-win7?color=blue)](https://github.com/yuunnn-w/deepseek-harness-win7/releases)

GitHub 仓库：**https://github.com/yuunnn-w/deepseek-harness-win7** · 最新正式版本：**[Latest Release (`releases/latest`)](https://github.com/yuunnn-w/deepseek-harness-win7/releases/latest)**（补丁项目 `0.1.4` 版本线，当前基于上游 DeepSeek Harness `0.4.1-alpha.1`；首个发布组合为 `0.1.0 + upstream 0.3.0-rc.4`）。GitHub 上只保留最新两份 Release，更早的 Release 与其 tag 会被自动清理。

许可说明：本补丁项目采用 **MITNC-1.0（`MIT + NO CLAUDE`）** —— 这是与 `kimi-code-win7` 一致的 source-available 许可证（非 OSI 认证开源许可证，含对 Anthropic 及其管线的使用排除，全文见 [`LICENSE`](./LICENSE)）。许可证仅覆盖本仓库中的补丁、overlay、兼容层、工具与文档；上游 DeepSeek Harness 保持其 MIT 许可且不会提交进本仓库。

## 下载安装（由 GitHub Actions CI 云端构建并发布）

**永久有效的最新版下载入口（始终指向最新两份已发布 Release 中最新的一份）：** [https://github.com/yuunnn-w/deepseek-harness-win7/releases/latest](https://github.com/yuunnn-w/deepseek-harness-win7/releases/latest)

- **当前上游构建**：Release tag **`v0.1.4+upstream-0.4.1-alpha.1`**（[Release 页面](https://github.com/yuunnn-w/deepseek-harness-win7/releases/tag/v0.1.4%2Bupstream-0.4.1-alpha.1)），安装包资产名 `deepseek-harness-win7-0.1.4+upstream-0.4.1-alpha.1-win-x64.exe` —— 由 `release.yml` 在 GitHub `windows-2022` 构建机上从 `upstream.json` + `overlay/` + `patches/series` 全自动构建并通过 REST API 发布（不上传本机二进制）。
- **SHA-256 校验**：每个 Release 页面都写明该包精确 SHA-256 与字节数，并附 `SHA256SUMS.txt`。发布工具在上传前会核对 GitHub 服务端返回的资产 `size`、`state` 与 `digest`（sha256），并回读 `SHA256SUMS.txt` 逐字节比对。下载后用 `certutil -hashfile deepseek-harness-win7-0.1.4+upstream-0.4.1-alpha.1-win-x64.exe SHA256` 与该页 / `SHA256SUMS.txt` 的值核对即可。
- **真机 Windows 7 验证记录**：首个基于 `0.3.0-rc.4` 的 `0.1.0` 安装包（`b41466ba…`）四套矩阵（`hostprobe` 13/13、`llmprobe`、`upgradeprobe` 15/15、`coexistprobe` 9/9）各连续两轮全过；`0.4.0-alpha.1` pin（`c6539eb`）真机 `hostprobe` 2×13/13 与 `llmprobe` 2× PASS。当前 pin `a27af8b`（`0.4.0-rc.1`）真机复测再次全过：`hostprobe` **13/13**、`llmprobe`（本地 OpenAI 模型 `http://192.168.0.110:8080/v1`，`qwen3.8-flash-next-iq3_xxs`）、Session 1 综合能力探针 **20/20 连续两轮**（Python 14 包/pip/venv、pnpm 离线安装、sharp、node-pty、koffi、文件关联、遥测、协议注册、CLI shim、PS2 查询、pwsh 沙箱）、headless Agent `pwsh` 工具探针 **2× PASS**。完整结论与已知 Win7 平台限制见 [`reports/manual/win7-verdict.md`](./reports/manual/win7-verdict.md)、`win7-capability-probe-2026-12-27.md`、`win7-pwshprobe-2026-12-27.md`、`win7-cua-assessment.md`、`win7-sandbox-session0-evidence.md`（CI 构建包的发布说明也如实标明其通过的是自动构建/打包门禁）。0.1.2 的改动（管道终端活动/前台检测、Win7 Session 0 私有沙箱桌面、补齐 coreutils `base64`/`sha256sum`）已通过完整 **14/14 真机 Win7 `hostprobe`**（`reports/manual/win7-hostprobe-2026-12-28T09-34-20Z`），含新增 Session 0 `sandbox0` 步骤与增强 `posix`/`terminal` 断言。0.1.3 的升级数据保留修复（升级时保留安装目录内非载荷用户文件/子目录/junction，删除旧目录不跟随重解析点）已通过真机 Win7 完整 **15/15 `upgradeprobe`**（`reports/manual/win7-upgradeprobe-2026-12-29T12-26-27Z`，旧包为真实 0.1.2）与 **14/14 `hostprobe`**（`reports/manual/win7-hostprobe-2026-12-29T12-36-26Z`）。0.1.4 适配上游 `0.4.1-alpha.1`（356 个提交：`bash-local`/`pwsh-local` 重构到 `LocalShellExecutor`、上游新增 Electron focus patch、cua 配置精简等），重新适配 3 条补丁并把上游 focus patch 接入 `runtime electron`（在 Win7 PE 通道之前应用到原版 `electron.exe`，打包主程序含 focus stub）；真机 Win7 `hostprobe` **14/14 PASS**（`reports/manual/win7-hostprobe-2026-12-29T16-33-31Z`），`upgradeprobe` 前 13 步全部 PASS（含 `repeat-upgrade` 保留用户文件/目录/junction、真实 0.1.3 旧包自定义路径与默认路径原地升级），最后一步 `final-uninstall-audit` 执行期间测试机 SSH 服务异常断开（TCP 22 无 banner 即断，非产品问题），待主机恢复后补跑。
- **未签名 per-user 安装包**：首次运行 Windows SmartScreen 可能提示未知发布者，核对上面 SHA-256 一致后点「仍要运行」即可。默认 per-user 安装到 `%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7`（无需管理员/UAC），裸 Windows 7 SP1 x64 零预装环境直接运行。
- **升级与官方共存**：以后出新版直接运行新安装包即可原地升级（也支持 `/D=` 换路径迁移和从首版默认目录原地升级）；与官方版全量隔离（独立 `appId`、`dsh-win7` 协议、`userData`、`~/.dsh-win7` home、`DSH_WIN7_HOME` 优先、独立 PATH 归属键与 updater 缓存）。真机两轮升级矩阵与真实官方 VxKex 版同机共存矩阵结论见 [`reports/manual/win7-verdict.md`](./reports/manual/win7-verdict.md)。
- **Release 版本号与 tag 规则**：每个 Release 的 tag 都是 `v<补丁版本>+upstream-<上游版本>`（同时带补丁项目版本号与上游 DeepSeek Harness 版本号），标题为 `v<补丁版本> (DeepSeek Harness <上游版本>)`，安装包资产名为 `deepseek-harness-win7-<补丁版本>+upstream-<上游版本>-win-x64.exe`。
- **Release CI 发布逻辑（`release.yml`）**：
  - **满足条件的状态只构建一次**：上游发布新 GitHub Release（含 prerelease）、上游主分支 `master` 出现尚未构建过的新提交、或我们仓库 `main` 有新提交时，构建一次并发布 Release。每 30 分钟定时轮询一次（`7,37 * * * *`），另有 `push` 到 `main` 与手动 `workflow_dispatch`（可指定上游 `ref`）触发。已构建的上游 release tag、上游 commit 与 `(我们 main commit, 上游 commit)` 组合通过 Release 正文中的构建元数据标记去重，轮询不会重复构建同一状态；CI 构建过程绝不向 `main` 回写提交（避免自触发死循环）。
  - **失败抑制规则（按上游状态）**：若最近一次真正执行了 `build-and-release` 的构建结果为失败（`failure`/`timed_out`），且从那之后我们 `main` 分支**没有新提交**，则只**不重试同一个失败的上游提交**（从该次运行的 `decide` 日志读取）；上游出现**新的** release tag/提交或主分支新提交时仍会尝试构建一次（每个上游状态只构建一次），我们 `main` 有任何新提交后即恢复正常规范构建。release tag 对应的提交若已构建过（例如由 main push 构建），按提交去重不会重复构建。门控判定跳过（`skipped`）和被取消（`cancelled`）的运行不算构建失败。
  - **只保留最新的两份 Release（节省 GitHub 空间）**：每次 CI 成功发布 Release 后（以及每次本地执行 `release upload` 完成校验后），`tools/release/prune.mjs` 立即检查仓库 Release 列表，**只保留最新发布（`published_at` 最新）的两份非草稿 Release**，其余旧 Release 连同对应的 git tag 一起删除（草稿 Release 不动）。因此固定下载入口请始终用 **[最新版本 (`releases/latest`)](https://github.com/yuunnn-w/deepseek-harness-win7/releases/latest)**；当有更新两份 Release 顶上来之后，旧 tag 直链（含 `v0.1.0+upstream-0.3.0-rc.4`）会被清理而失效，届时请从最新 Release 页面下载并按该页 `SHA256SUMS.txt` / 页面标注 sha256 校验。
  - Release 通过 GitHub REST Releases API（`tools/release/upload.mjs`）直接创建（**不推送 git tag**，因此发布动作本身不会再次触发 tag 构建），流式上传安装包并在替换旧资产前核对 GitHub 服务端 `size`/`state`/`digest`（sha256）。
- 维护者发布新补丁版本命令：`node tools/cli.mjs release prepare --version 0.1.4` 后执行 `PROXY=http://127.0.0.1:7890 make release-upload VERSION=0.1.4`（流式上传并在移除旧资产前核对 GitHub 服务端 `digest` sha256，tag 自动带 `+upstream-<上游版本>`）。

---

## 与官方 DeepSeek Harness 的区别

官方 Windows 版面向 Windows 10/11：Electron 44/Chromium 静态或动态调用 Win8/10 API 与 WinRT 契约，终端依赖 ConPTY（`condrv.sys` 内核驱动），Computer Use 依赖 Win10 19041+ 能力，CPython 3.12 使用 Win8 的 `LoadLibraryExW` 搜索标志及 `Pss*`/`CopyFile2`/`PathCch*` 函数，MSYS2/Node 等还依赖 UCRT 和现代加载器行为。这些在裸 Win7 SP1 上会直接表现为加载失败（`0xC0000135`/`0xC0000139`）、`ERROR_INVALID_PARAMETER` 或 Chromium 启动期 `int3` 崩溃。

| 方面 | 官方 DeepSeek Harness（Windows） | `deepseek-harness-win7`（Win7 SP1 x64） |
| --- | --- | --- |
| 目标机前置环境 | Win10/11，系统自带 UCRT 与新版加载器 | **裸 Win7 SP1 x64（6.1.7601）**。不需要系统预装 Node、Python、Git/Bash、PowerShell 7、.NET 4.8、KB2999226 UCRT、KB2533623 或 VxKex |
| PowerShell | 从系统 Program Files / PATH 查找 pwsh | **只内置一份**便携版 PowerShell **7.2.24 LTS** 在 `resources/runtime/pwsh/`（保持微软签名原字节与自带 UCRT）。**绝不通过 MSI 再装一套系统 pwsh**，不占两套空间、不需要管理员权限。7.2 LTS 是上游支持 Win7 的最高 PowerShell 线（7.3+ 的 .NET 7+ 上游已移除 Win7 支持） |
| Bash / coreutils / Git | 系统 Git Bash / 环境 | 内置**最新 Git for Windows MinGit 2.56.1.2** 到 `resources/runtime/posix/`：**bash 5.3.20**、coreutils **9.0**、sed **4.10**、grep **3.12**、awk **5.4.2**、git **2.56.1**。MinGit 最小包省略的 `base64.exe` / `sha256sum.exe` 由同一 Git for Windows 版本、sha256 固定的 PortableGit 归档补齐（同为 GNU coreutils 9.0）。绝不为了 Win7 降成 bash 5.2/coreutils 8.32 这类旧版本拖累 Agent 工作 |
| Node 与 Python | 上游锁定下载 | 上游锁定的 **Node 24.22.3** 与 **CPython 3.12.14** 及锁定 wheel（numpy 2.3.5、pandas 3.0.1、Pillow 12.3.0、lxml 6.1.3、python-docx/pptx、openpyxl、XlsxWriter、pypdf 等）内置在 `resources/runtime/primary-runtime/`，经 PE 改写并配内置 UCRT/VC 运行库 |
| 兼容层 | 无（直接调系统 API） | 安装目录内置 `win7fixups.dll`（`-nostdlib` 零 UCRT 依赖的 C 实现）+ 完整 `api-ms-*.dll` 前转 DLL + PE 导入改写（`relink` / `shimimports` / `staticOrdinals`）+ 经过验证的 Chromium 二进制补丁点，全部**随安装目录自包含** |
| 对系统的改动与注入 | 官方安装器 | **默认 per-user 安装、无需 UAC 提权；绝不写 `System32`/`SysWOW64`；无 IFEO 劫持、无 AppInit、无 DLL 注入、运行不依赖 VxKex**。卸载干净 |
| 交互式伪终端 | `node-pty` ConPTY | Win10 以下内核走**管道伪终端 `PipeTerminalHandle`**（Win7 没有 `condrv.sys` 驱动，用户态无法伪造）。支持交互输入输出与进程树终止；活动/前台检测结合 Toolhelp32 进程树（排除 `conhost.exe`/`OpenConsole.exe` 控制台宿主）与受控 shell 的 OSC `133;D;` 提示符标记——有子进程时 `busy`、有明确提示符且无存活子进程时 `idle`、其余如实 `unknown`；不提供屏幕缓冲 API |
| Computer Use（Windows CUA） | 在支持的 Win10 19041+ 机器开启 | **在 Win7 干净禁用**（`cua.patch.yml` 的 `disabled` + `DSH_WIN7_COMPAT=1`；详细评估见 `reports/manual/win7-cua-assessment.md`）：上游 `dsh-cua-windows` 是框架依赖 `net48`（裸 Win7 无 .NET 4.8）、硬编码要求 `Windows 10 build 19041 or later`，且依赖 WinRT `Windows.Graphics.Capture`（`combase.dll`）、`GetDpiForWindow`/`SetThreadDpiAwarenessContext`、`shcore.dll`、`GetApplicationUserModelId`、`shell:AppsFolder`（Win7 均缺失）；`app-cast` 退出码 3，animator 需要 D3D12/DirectComposition。其余 Agent 工具照常可用 |
| 自动更新、用户数据与隔离 | 官方更新源、默认 `~/.dsh`、Electron `userData`、协议 `dsh://` | **关闭官方自动更新**（防止官方更新器把打过 Win7 PE 补丁的二进制覆盖成 Win10 版）。与官方全量隔离的独立身份：主程序 `DeepSeek Harness Win7.exe`、`appId` `dev.deepseek-harness-win7.app`、显式 NSIS GUID `e0f68cf3-0f6d-54ca-ae26-44167b38c760`、AUMID `dev.deepseek-harness-win7.app`、协议 **`dsh-win7`**（运行时也绝不改写官方 `dsh` 协议）、Electron userData `%APPDATA%\DeepSeek Harness Win7`、默认 Harness home **`~/.dsh-win7`**（自定义用 **`DSH_WIN7_HOME`**，注册表持久的官方全局 `DSH_HOME` 不继承（显式单进程 `DSH_HOME` 仍兼容））、共享 agents 根 **`~/.agents-win7`**（`DSH_WIN7_AGENTS_HOME`）、全新默认安装目录 **`%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7`**、独立 PATH 归属键 `Software\DeepSeekHarnessWin7\Command`。**支持正常升级**（原地升级、换路径升级、旧 Win7 版升级到新 Win7 版），可与官方版同机共存 |

**Windows 7 能力限制实测说明（2026-12-28 更新）**：Windows 上 Agent 默认 shell 工具是 **pwsh**（`tool-pwsh` + Windows ACL 沙箱），在交互式桌面会话中工作正常（workspace-write/read-only 边界已真机验证）；上游在 Windows 默认禁用 `tool-bash`，MSYS/Git Bash 在写限制受限令牌下无法初始化（`couldn't create signal pipe, Win32 error 5`，见上游 `dsh-win-gitbash#10`），而沙箱外的 bash/git 正常。在非交互式 **Session 0**（SSH/服务）中 Win7 之前会让受限令牌沙箱子进程以 `0xC0000142` 失败；补丁 `10-win7/0011` 现已在 NT 6.1 Session 0 下为受限令牌子进程创建私有窗口站 + `Default` 桌面（Everyone DACL + Low 完整性标签）并通过 `STARTUPINFO.lpDesktop` 传入。该私有桌面路径已通过构建主机 Session 1、Session 0 SYSTEM 任务、打包后的 `sandbox_probe.mjs` 以及 2026-12-28 真机 Win7 14/14 `hostprobe`（`win7-hostprobe-2026-12-28T09-34-20Z`，含新增 `sandbox0` 与增强 `posix`/`terminal`）验证（见 `reports/manual/win7-verdict.md`）。

### 四条核心原则

1. **裸 Win7 SP1 x64 自足**：所有运行环境在安装目录内各内置一份，不依赖测试机环境，也不写第二套系统运行环境。
2. **绝不随意降版**：Bash/Git/Python/Node/Electron 保持上游现代版本，靠兼容层吸收 API/加载器差异。唯一有上限的 PowerShell 7.2.24 LTS 是上游 .NET 7 砍掉 Win7 的硬边界，不是人为降版。
3. **不伪造能力**：不支持的原语按契约返回明确的错误码或空值（`E_NOTIMPL`、`ERROR_NOT_SUPPORTED`、`FALSE` 等），让调用方走真实降级分支；所有语义差异（如 `relink` 后时钟精度、管道终端活动状态、Win7 内核不强制进程缓解策略等）都在 [`docs/win7-compat.md`](./docs/win7-compat.md) 与 [`SECURITY.md`](./SECURITY.md) 如实记录。
4. **运行不依赖 VxKex、不复制 VxKex 代码**：仅借鉴其架构/ABI 思路并用反汇编核实参数约定，C 代码与 PE 改写全部自写，靠 Windows 原生加载器从安装目录加载。

---

## 使用者指南：安装与运行

### 产物位置

构建成功后（unsigned 本地构建）：

- NSIS 安装包：
  `D:/dsh-win7-out/deepseek-harness-win7-<版本>-win-x64-unsigned.exe`
- 解压/安装后的 `<install>` 目录包含：
  - `DeepSeek Harness Win7.exe`（打过 Win7 兼容补丁的主程序 GUI）；
  - `dsh.cmd`（顶层命令行入口，转发到 `resources\runtime\cli\bin\dsh.cmd`）与 **`dsh-win7.cmd`**（无冲突命令入口，转发到同目录 `dsh-win7.cmd`；与官方 `dsh` 同机共存时不会撞命令名）；
  - 根目录和 `resources\win7-kit\` 下的 `win7fixups.dll`、`api-ms-*.dll` 前转、`ucrtbase.dll`/`api-ms-win-crt-*`、VC 运行库；
  - `resources\runtime\pwsh\`（唯一的便携 PowerShell 7.2.24）、`resources\runtime\posix\`（bash/git/coreutils）、`resources\runtime\primary-runtime\`（Node 24.22.3 + CPython 3.12.14 + pnpm）；
  - Electron `LICENSE.electron.txt`/`LICENSES.chromium.html`、上游汇总第三方声明 `UPSTREAM-THIRD_PARTY_NOTICES.txt`（根目录与 `resources/win7-kit/` 各一份）、PowerShell 的 `LICENSE.txt`/`ThirdPartyNotices.txt`、CPython 的 `LICENSE.txt`、MinGit 的 `LICENSE.txt` 与 `usr/share/licenses/`、LibreOffice 的 `licenses/` 与 `sources/`。

> 本地构建产物未做代码签名（文件名含 `-unsigned`）。Windows SmartScreen 首次运行可能提示未知发布者；你可以核对文件 sha256 或直接从源码按下面步骤构建。

### 图形界面安装（推荐）

1. 双击 `deepseek-harness-win7-...exe` 安装包。
2. 默认 **per-user 安装**（`asInvoker`，**不需要管理员权限**）。**全新安装**（没有已注册的 Win7 安装记录、也没有传 `/D=`）的默认安装目录是 **`%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7`**（明确以 `-win7` 结尾、路径不含空格），欢迎页可改路径；若机器上已有注册过的本 Win7 版安装，安装器自动沿用已登记的 `InstallLocation` 做原地升级。
3. 从开始菜单或运行 `<install>\DeepSeek Harness Win7.exe` 启动 **DeepSeek Harness Win7**。
   - 默认 Harness 数据目录是 `%USERPROFILE%\.dsh-win7`（与官方默认的 `~/.dsh` 隔离）；默认共享 agents 根目录是 `%USERPROFILE%\.agents-win7`（与 `~/.agents` 隔离）。
   - **自定义数据目录的专属环境变量是 `DSH_WIN7_HOME`**（共享 agents 根用 `DSH_WIN7_AGENTS_HOME`）。Win7 进程内 home 优先级：`DSH_WIN7_HOME` → **本次进程显式传入的 `DSH_HOME`**（与 Windows 注册表 `HKCU\Environment`/`HKLM` 中持久保存的官方 `DSH_HOME` 不同，或注册表里没有持久值）→ 隔离默认值 `~/.dsh-win7`。**Explorer 从注册表继承来的官方全局环境变量 `DSH_HOME`**（进程 `DSH_HOME` 值等于持久注册表值）会被**忽略**并改用 `~/.dsh-win7`——因此官方的系统/用户级环境变量绝不会劫持 Win7 home，而用户/脚本有意在单次启动时显式设置的 `DSH_HOME=...`（以及上游冒烟测试）仍然正常工作。bootstrap 会把 `process.env.DSH_HOME` 同步成解析后的隔离 home，直接读它的上游代码也拿到同一目录。
   - Electron `userData`（cookies、缓存、窗口状态、语言缓存）在 `%APPDATA%\DeepSeek Harness Win7`，绝不用官方 Electron 的 userData。
   - 模型 API Key 和设置方式与上游 DeepSeek Harness 相同。不会从官方 `~/.dsh` 隐式迁移配置；如需沿用官方配置，请自行把需要的配置文件复制到 `~/.dsh-win7`（与 `kimi-code-win7` 同一原则：两个产品状态独立）。

### 静默安装与卸载

上游自定义 NSIS 安装器有严格约束（见上游 `tests/windows-installer-smoke.ps1`）：

```bat
REM 静默安装到默认路径（%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7）：
deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe /S

REM 或静默安装到指定目录（/D= 必须放最后、不加引号）：
deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe /S /D=D:\Tools\dsh-win7
```

- 退出码 **0**：成功。
- 退出码 **2**（上游设计如此）：传了 `/allusers`（拒绝，只支持 per-user）、目标目录是**非空的外部目录**（已登记的本产品 `InstallLocation` 除外）、或目标应用**正在运行中**。安装前先关闭运行中的 Win7 版窗口。
- 静默卸载：
  ```bat
  "D:\Tools\dsh-win7\Uninstall DeepSeek Harness Win7.exe" /S
  ```
  卸载器使用包内 `pwsh` 做注册清理，删除：已安装载荷、我们的卸载注册表项（`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\e0f68cf3-0f6d-54ca-ae26-44167b38c760`）与安装登记键（`HKCU\Software\e0f68cf3-...`）、我们的 `dsh-win7` 协议键（仅当其命令指向我们的主程序时）、我们拥有的 PATH 命令项、我们的桌面/开始菜单快捷方式、我们的 Electron `userData`（`%APPDATA%\DeepSeek Harness Win7`）和我们的更新缓存目录（`%LOCALAPPDATA%\DeepSeek-Harness-win7-updater`）。它**绝不动** Harness home（`~/.dsh-win7` 或 `DSH_WIN7_HOME` 里的会话/凭据/配置永远保留，由你自行决定是否删除），也**绝不动**官方 `~/.dsh`、官方 `dsh://` 协议、官方 Electron userData（`%APPDATA%\@deepseek-ai\dsh-desktop`）、官方更新缓存、官方 `OwnerKey` 或官方快捷方式。

### 升级与和官方版共存（直接回答两个问题）

**问题一：如果机器上原来装了这个 Win7 版软件，后续运行新版安装包能正常升级吗？——能，已按真实安装包矩阵设计并在真机验证。**

| 原机器状态 | 运行命令 | 升级行为 |
| --- | --- | --- |
| 已装本 Win7 版在路径 `X` | `new-installer.exe /S`（不传 `/D=`） | 读取已登记的 `HKCU\Software\e0f68cf3-...\InstallLocation` = `X`，**在 `X` 原地升级**（目录事务替换：新载荷先解到 `X.new-<guid>`，旧目录改名为 `X.old-<guid>`，新目录提升为 `X`，随后把旧目录中不属于旧载荷的用户文件/子目录/junction 迁入 `X` 并删除旧目录，失败回滚恢复旧目录），升级后只有 **1 个**卸载项 |
| 同上，显式指定同路径 | `new-installer.exe /S /D=X`（`/D=` 放最后） | 在 `X` 原地升级（`path.nsh` 检测到登记 `InstallLocation == $INSTDIR` 且主程序存在，允许非空目录升级） |
| 想换安装目录到 `Y` | `new-installer.exe /S /D=Y` | 新包装到 `Y`；旧卸载器以 `/S /KEEP_APP_DATA`（不带 `--updated`）运行 → **用户数据（Electron userData 与 Harness home）保留**，旧目录内载荷与旧路径注册/快捷方式/PATH 归属清理，登记 `InstallLocation` 与唯一卸载项指向 `Y`（旧目录可能留下空文件夹壳，可用资源管理器删掉，里面没有残留载荷文件） |
| 最早的第一版 Win7 安装包（默认路径带空格 `...\Programs\DeepSeek Harness Win7`） | `new-installer.exe /S` | 看到已登记 `InstallLocation` 后**沿用在原旧默认路径原地升级**，**不会**在 `...\DeepSeek-Harness-win7` 再装出第二份 |
| 第一版 Win7 版曾开启命令行 PATH 注册（当时共用 `HKCU\Software\DeepSeekHarness\Command`） | 升级安装新版到同一目录 | 安装器检测到旧 `OwnerKey` 的 `Directory` 确实指向含 `DeepSeek Harness Win7.exe` 的 Win7 安装 `bin` 且等于当前 `bin` 时，自动把 `Directory`/`PathWasAbsent`/`RetainedEntries` 迁到 `HKCU\Software\DeepSeekHarnessWin7\Command` 并清掉旧键对应值，`Path` 里的目录项保持不变；若 `Directory` 属于官方目录则绝不触碰 |

升级**保留**：Harness home（`~/.dsh-win7` 或 `DSH_WIN7_HOME`，在 `<install>` 之外，会话/凭据/配置/工作区永远保留）、Electron `userData`（升级时 `userData` 清理均被 `isUpdated` 或 `/KEEP_APP_DATA` 跳过）、原地升级时的 PATH 命令项，以及**你放在 `<install>` 安装目录里的非载荷文件、子目录和 junction/符号链接**（0.1.3 起：安装器每次安装都会写入 `.dsh-win7-install-manifest` 记录自己装出的载荷条目；升级时把旧安装目录中不属于旧载荷的条目迁入新目录，同名冲突以新载荷为准；旧版安装目录没有 manifest 时按“新载荷里不存在即用户文件”回退；删除旧载荷目录改用不跟随重解析点的清理方式，junction 只删链接本身、绝不进入目标目录；若迁移/清理失败则保留 `.old-*` 目录并延迟清理，不会丢数据）。升级**替换**整个 `<install>` 目录里的**载荷部分**（旧载荷文件及新版本已移除的旧载荷文件会被删除）。若安装前检测到程序还在运行，静默安装会以退出码 `2` 退出、不修改已装文件。官方自动更新保持关闭，升级方式就是运行更新的 `deepseek-harness-win7` 安装包。

**问题二：机器上原来装了官方 DeepSeek Harness，装我们的 Win7 版会冲突/互相覆盖/卸载误删吗？——不会，两者完全隔离、可同机共存。**

- **路径与程序身份**：`appId` `dev.deepseek-harness-win7.app`（官方 `com.deepseek.harness`）、显式 NSIS `guid` `e0f68cf3-0f6d-54ca-ae26-44167b38c760`（与首版 Win7 包 UUID v5 一致，保证跨版本注册表连续）、卸载键 `...\Uninstall\e0f68cf3-...` 与安装登记键 `HKCU\Software\e0f68cf3-...` 全部独立于官方；默认目录 `%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7`；主程序/快捷方式/卸载显示名都是 `DeepSeek Harness Win7`；AUMID `dev.deepseek-harness-win7.app`。
- **协议**：打包注册与运行时 `app.setAsDefaultProtocolClient` 都用 **`dsh-win7`**（`HKCU\Software\Classes\dsh-win7`），**绝不注册或改写 `dsh`**，因此不会抢走官方 `dsh://` 链接处理权；卸载只删指向我们 exe 的 `dsh-win7` 键。
- **用户数据目录**：Electron `userData` 固定为 `%APPDATA%\DeepSeek Harness Win7`（`main.ts:96` 首次读取 `userData` 之前的 `initDesktopWin7Env()` 里通过 `app.setName` + `app.setPath('userData', ...)` 设置，且 `extraMetadata.productName` 也写进打包 `package.json`）；卸载时 Win7 分支跳过 `APP_PACKAGE_NAME`（`%APPDATA%\@deepseek-ai\dsh-desktop`，官方默认 userData 所在目录）清理，只删 `%APPDATA%\DeepSeek Harness Win7` 和 `%LOCALAPPDATA%\DeepSeek-Harness-win7-updater`，**不会误删官方 userData 或官方更新缓存**。
- **环境变量与 home**：Harness home 默认 `~/.dsh-win7`、专属覆盖变量 `DSH_WIN7_HOME`；共享 agents home 默认 `~/.agents-win7`、专属覆盖变量 `DSH_WIN7_AGENTS_HOME`。优先级为 `DSH_WIN7_*` > 显式单进程 `DSH_HOME`/`DSH_AGENTS_HOME`（区别于注册表持久值）> 隔离默认目录；**持久保存在 Windows 用户/系统环境注册表里的官方 `DSH_HOME`/`DSH_AGENTS_HOME` 会被忽略**（与进程环境值比对注册表判定）。子进程环境先经上游 `childEnv` 清洗掉环境里的 `DSH_*`，再由 `applyWin7BundledEnv` 补回隔离的 `DSH_HOME`/`DSH_AGENTS_HOME`（显式传给子工具的 `env` 参数仍生效），所以 Agent 启动的子 bash/pwsh/dsh 也拿到隔离 home。
- **PATH 归属键与互斥体**：独立 `HKCU\Software\DeepSeekHarnessWin7\Command` 与 `Global\DeepSeekHarnessWin7.Command.<sid>`，与官方 `Software\DeepSeekHarness\Command` 互不相干；PATH 修改按上游指纹/`RetainedEntries` 规则只增删自己拥有的 `bin` 目录。运行 `command-path.ps1` 用的是内置 `pwsh.exe` 7.2.24（非系统 PS 2.0）。

有意的边界说明（透明列出）：
- 终端命令名：保留 `dsh.cmd` 兼容上游脚本，同时额外提供无冲突的 **`dsh-win7.cmd`**（`<install>\dsh-win7.cmd` 恒可用；`resources\runtime\cli\bin\dsh-win7.cmd` 会在开启应用内命令注册时随 `bin` 一起进 PATH）。若把官方和我们的 `bin` 都加进 PATH，裸敲 `dsh` 按 PATH 先后解析——请用 **`dsh-win7`** 明确调用 Win7 版。
- 项目工作区内的 `AGENTS.md`、`.agents/skills` 属于按项目共享的上游约定，不属于全局 home；全局用户级指令根已隔离为 `~/.dsh-win7` 与 `~/.agents-win7`（远端执行主机守护进程的 `.dsh`/`.agents` 根指远端机器自己的 OS home 约定）。

### 命令行（`dsh` / `dsh-win7`）与 Web UI

用 `<install>\dsh-win7.cmd` 或 `<install>\dsh.cmd`（或 `resources\runtime\cli\bin\` 下对应 `.cmd`）。它们通过 `ELECTRON_RUN_AS_NODE=1` 调用安装目录内的 `DeepSeek Harness Win7.exe` 加载 `app.asar` 内的 CLI，**完全不依赖系统 PATH 上有没有 `node.exe`**。同机装有官方 `dsh` 时优先用 `dsh-win7.cmd`。

```bat
set "INSTALL=D:\Tools\dsh-win7"
"%INSTALL%\dsh.cmd" --version
"%INSTALL%\dsh.cmd" web --help

REM 在本机回环地址启动浏览器版 Web UI（打印带 token 的 URL，--no-open 不自动弹浏览器）：
"%INSTALL%\dsh.cmd" web --no-open --host 127.0.0.1 --port 8080

REM 无头模式跑一次任务（API Key 通过环境变量或上游配置提供）：
set DEEPSEEK_API_KEY=sk-...
"%INSTALL%\dsh.cmd" --profile headless "阅读当前目录的 README.md 并总结"
```

Web UI 启动后会在标准输出打印 `dsh web:` 行和带一次性 token 的根 URL（形如 `http://127.0.0.1:8080/?...token...`）。上游有浏览器信任围栏，**首次请完整打开它打印的带 token 的 URL**（成功后会种下签名 cookie），在 Win7 可用的现代浏览器或局域网另一台机器浏览器（配好 `--host`/`--public-url`/`--trusted-host`，详见 `dsh web --help`）中访问。

---

## 开发者指南：从源码构建

### 构建机前置要求（构建机用 Win10/11，产物跑 Win7）

| 工具 | 要求 | 用途 |
| --- | --- | --- |
| Git for Windows + `curl.exe` | 在 PATH 上 | 上游镜像抓取、`ssh`/`scp` 真机测试、下载归档 |
| Visual Studio 2022 (17.x) C++ 工具 | x86 与 x64 MSVC 工作负载（`vswhere -version [17.0,18.0)` 能找到） | 原生模块与 `.node` helper 编译、x86 NSIS `window-frame.dll` —— 在 Win7 构建模式强制选 VS 2022，避免选到 VS 18 导致 ABI/工具链不兼容 |
| .NET SDK | `dotnet` 在 PATH 上（实测 SDK 9.0.321 / 11.0.101） | 上游打包固定会 `dotnet publish` 编译其 `net48` `cua-windows` helper（虽然 Win7 运行时禁用 CUA，打包完整性校验仍要求该产物存在） |
| MinGW-w64 GCC | `x86_64-w64-mingw32-gcc` 在 PATH（如 [w64devkit](https://github.com/skeeto/w64devkit)），或设 `DSH_WIN7_KIT_CC` | 编译 `-nostdlib` 的 `win7fixups.dll`、`api-ms-*` 前转 DLL 和 `kit-smoke.exe` |
| Windows SDK UCRT `10.0.19041.0` Redist 与 VS 2022 Redist `14.44.35112` | 标准 VS 2022 安装内已带 | 提取按 sha256 校验的内置 UCRT/VC DLL（`config/redist-manifest.json`），只放进安装目录不写 `System32` |
| 网络 / 代理 | 需要代理才能下 GitHub Releases 时配置（本机代理 `http://127.0.0.1:7890`） | MinGit、PowerShell、Electron、YY-Thunks 归档；npm registry 与 nodejs.org 下载。GitHub Actions CI 默认直连（除非设置仓库变量 `DSH_WIN7_PROXY`） |

构建机自身的 Node 24.22.3、pnpm 11.28.5、pwsh 7.2.24 全部由 `make toolchain` 按固定 sha256 下载到 `.cache/toolchain/` 隔离使用，**不会改动也不依赖系统 Node/pnpm 版本**。

### 快速开始

```sh
# 本机需要代理访问 GitHub 时（make 会导出 http(s)_proxy）：
export PROXY=http://127.0.0.1:7890

make toolchain vendor sync work check
make kit kit-smoke test
```

生成免安装目录或完整 NSIS 安装包：

```sh
# 免安装目录 win-unpacked + 全部 PE 钩子 + 运行时准备 + 上游 smoke-packaged-runtime：
make build-app
# 输出目录：
#   D:/dsh-win7-out/win-unpacked

# 完整 unsigned NSIS 安装包 + 包断言门禁 + graph 门禁 + 静默安装/卸载检查：
make build-dist
# 安装包输出目录：
#   D:/dsh-win7-out/
```

不用 `make` 也可以直接调用零依赖 Node CLI（配方在 `config/build.json`）：

```sh
node tools/cli.mjs toolchain prepare
node tools/cli.mjs vendor fetch --no-clean
node tools/cli.mjs build app
node tools/cli.mjs build dist
```

**本地构建纪律：**
- **绝不在同一个 `work/` 上并行跑两个构建。** 上游 `package-target.ts` 写固定的 `.desktop-build` 目录，失败时还会清空重建 `dsh/`；两个实例并发会互相覆盖文件和日志。重启构建前确保上一个进程树已彻底退出（无残留项目 `node.exe`/`dotnet.exe` 子进程），也不要把新构建重定向到正在写入的日志文件。
- 不要手改 `patches/*.patch`，也不要在 `work/` 手改后不 `reroll`。标准流程见 [`AGENTS.md`](./AGENTS.md) 与 [`docs/patch-policy.md`](./docs/patch-policy.md)（`work/` 修改 → commit / `--fixup` → `rebase --autosquash`（注意 overlay base 提交的特殊处理）→ `patch reroll` → `patch lint`）。

### 构建后的门禁命令

```sh
U=D:/dsh-win7-out/win-unpacked

# 包内容断言 + Chromium 补丁点验证 + 包内 kit 一致性 + 严格 PE 导入审计 + 核心入口 graph 闭包：
node tools/cli.mjs package check --dir "$U"

# 在构建主机从非程序目录的临时 cwd 启动各二进制探针（非 GUI）：
node tools/cli.mjs win7 runcheck --dir "$U"

# 显式入口的传递依赖闭包：
node tools/cli.mjs win7 graph --root "$U" \
  --entry "DeepSeek Harness Win7.exe" \
  --entry "resources/runtime/primary-runtime/dependencies/node/bin/node.exe" \
  --entry "resources/runtime/primary-runtime/dependencies/python/python.exe" \
  --entry "resources/runtime/posix/usr/bin/bash.exe" \
  --entry "resources/runtime/posix/cmd/git.exe"

# 跑过 build-dist 后做静默安装/运行/卸载检查：
node tools/cli.mjs package install-check

# 生成 dist/release-notes.md 与 dist/release-meta.json：
node tools/cli.mjs release prepare
```

上游打包末尾还会自动执行 `smoke-packaged-runtime.ts`（核对 runtime descriptor 的 sha256 与磁盘一致、在打包后的 Electron Node 下加载原生模块、启动 Host 并做 Office 转换冒烟）。我们的 `win7 apply` 钩子都放在 `prepareRuntimeManifests` / `writeDesktopRuntime` **之前**，所以上游完整性哈希记录的正是 Win7 修补后的文件哈希；对 `.node` 的 PE 改写也会同步刷新旁边的 `.json` 构建记录 sha256。

### 运行上游相关包的单元测试

用隔离的 Node 24.22.3 + pnpm 11.28.5（不要用不符合上游 `engines` 的系统 Node）：

```sh
N="$PWD/.cache/toolchain/node-v24.22.3/node.exe"
PNPM="$PWD/.cache/toolchain/pnpm-11.28.5/bin/pnpm.cjs"
(cd work && "$N" "$PNPM" exec vitest run \
  packages/shell/pwsh-local/tests \
  packages/shell/bash-local/tests \
  packages/subprocess/subprocess-local/tests \
  packages/telemetry/host-environment/tests)
```

注：Windows 上上游 `vitest.config.ts` 的 `windowsUnsupportedTests` 会排除 `bash-local` 和部分 `subprocess-local` 套件（如 `spawn.spec.ts`/`terminal.spec.ts`，它们属于 POSIX 通道测试）。我们在 Windows 特有的 `bash-local` 内置路径选择与 `childEnv` 注入另用 `tsx` 直接对源码模块做了断言；管道终端用 `terminal_probe.mjs`（宿主 `DSH_WIN7_FORCE_PIPE_TERMINAL=1`、真机走自然 OS 版本路由）验证。`file-applications-windows.spec.ts` 可分别在默认 `powershell.exe` 回退和 `DSH_WIN7_PWSH_EXE` 指向内置 `pwsh.exe` 两种模式下运行（两种模式均已实测通过）。

Job 容器能力探测与回退（`10-win7/0008`）涉及 `win32-process` 与 `windows-job.ts`，在 Windows 宿主上用 `--project thread-safe --exclude "**/__nonexistent_exclude__/**"` 显式运行 `packages/subprocess/win32-process/tests` 全部 7 个文件加 `windows-job.spec.ts`（合计 81 项测试全过，`tsc -b` 含 `sandbox-windows-acl` 通过，`oxlint` 0 警告 0 错误）；探测函数 `probeCurrentTokenJobSupport(api, releaseVersion = os.release())` 接受显式版本参数，单测直接传 `'6.1.7601'` 与 `'10.0.22631'` 覆盖 NT 6.1 外层 Job 拒绝、非外层 Job 放行、`IsProcessInJob` 调用失败与 Win8+ 嵌套 Job 不受影响四个分支（注意 Node 24 内置 ESM 模块命名空间不可 `vi.spyOn`）。`local.spec.ts` 被上游显式列入 Windows 排除表，强行绕过排除在宿主跑会有 1 项上游既有的 disposal 竞态用例失败（其失败路径与本次改动无关）。真机外层 Job（OpenSSH 会话内）下的 `bash` 子进程 spawn 由 `upgradeprobe` 的 `env-isolation` 步骤在 Win7 上实测验证（自动走 `'fallback'` 通道成功执行）。

---

## 真机 Windows 7 验证（`win7 hostprobe`）

真机验证是可重复的一键命令，不靠手工笔记。默认连接参数（可用环境变量覆盖）：

- `WIN7_HOST` = `192.168.0.107`、`WIN7_USER` = `azusa`（或 `WIN7_HOST=azusa@192.168.0.107`）、`WIN7_PORT` = `22`；
- `WIN7_DEST` = `D:\Code\deepseek-harness-win7-test`（强制要求位于 `D:\Code\` 下且**不含空格**，由 `tools/win7/hostprobe.mjs` 检查）。

```sh
# 全流程：连通性检查 -> 上传安装包/kit/脚本 -> 跑 14 个步骤 -> 增量写报告：
node tools/cli.mjs win7 hostprobe --installer D:/dsh-win7-out/<安装包>.exe

# 只重跑部分步骤（不重传几百 MB 安装包；加 --with-push 会先重传最新脚本）：
node tools/cli.mjs win7 hostprobe --steps node,python,pwsh,web
node tools/cli.mjs win7 hostprobe --step python --with-push

# 只做连通性检查：
node tools/cli.mjs win7 hostprobe reachability
```

### 如何在不卸载测试机软件的前提下证明「零预装裸机可用」

- 每个被测子进程启动时环境块里 `PATH` **只给 `C:\Windows\System32;C:\Windows`**（绝不含测试机已装的 Git、Python、PowerShell 7、Node 目录），并把 `APPDATA`/`LOCALAPPDATA`/`USERPROFILE`/`TEMP`/`HOME`/`DSH_WIN7_HOME` 隔离到 `<WIN7_DEST>` 内，因此借不到测试机预装的软件，也不污染你的个人账户数据。
- `preconditions` 检查 OS 版本 `6.1.7601` SP1、注册表 IFEO 里我们的可执行文件名没有被设 `Debugger` 或 `UseFilter`（排除 VxKex 接管）、当前 PowerShell 进程里没有任何 `kexdll`/`verifier`/`kxcryp` 模块。
- 用**进程实际加载的模块路径**证明内置运行库生效（而不是只看“能跑”）：Node/Electron 在进程内用 `process.report.getReport().sharedObjects`，Python 由 PowerShell 在子进程存活窗口期调 `Process.Modules`，pwsh 在自身进程内枚举模块 —— 断言 `win7fixups.dll` 和 `ucrtbase.dll` 都来自**安装目录内**，并在 Win7 上明确要求**没有从 `C:\Windows\System32\ucrtbase.dll` 加载 UCRT**（绝不靠删 `System32` 文件做测试）。
- GUI 在 **Session 1 交互会话**启动：SSH 默认在不可交互的 Session 0，所以通过一次性计划任务（`/IT` + `schtasks /Run`）把 `gui_launch.ps1` 投送到登录用户的桌面会话执行。检查可见顶层窗口（`EnumWindows`）、窗口响应状态（`.Responding`）、主/renderer 进程在 40 秒内持续存活、模块来源，并抓两张桌面截图回传到本地 `reports/manual/win7-hostprobe-<stamp>-shots/`。
- 14 个步骤覆盖：前置环境核查、真实 `/S /D=` 静默安装、kit-smoke 双模式（在真 Win7 上前转 DLL 是从磁盘真加载的，Win10/11 上测不到这一点！）、Node 与 Electron-as-Node（`node:sqlite`、koffi FFI 调用 `GetCurrentProcessId`、UCRT/kit 模块来源）、Python 完整探针（`os.getppid`、`CopyFile2`、`AddDllDirectory` LIFO/移除恢复 + `ctypes` 裸名加载、numpy/pandas/PIL/lxml/docx/xlsx/pptx/sqlite/ssl/lzma）、内置 pwsh 版本与 UCRT 来源、bash 5.3 管道工具与 git 提交（含 GNU coreutils 9.0 `base64`/`sha256sum` 版本与编码/哈希探针）、`libreoffice-kit` 官方 CLI 的 docx→pdf 转换（验证 `%PDF` 头与体积）、真实 `LocalSubprocessRuntime` 管道终端会话（含 busy/子进程前台/idle 转换断言）、Session 0 `sandbox0` 探针（私有沙箱桌面、workspace-write 内写成功/外写拒绝、read-only 拒绝、继承 stdio runner 路径）、`dsh.cmd --version` 与 `web --help`、`dsh web` 本地 HTTP 200 HTML 响应、Session 1 GUI + 截图、静默卸载清理验证。
- 报告写入 `reports/manual/win7-hostprobe-<stamp>.md` 和 `.json`，**每跑完一步立即落盘** —— 就算 Win7 机器中途突然断电，已验证的结果也不会丢。
- **当前实测状态**：0.1.4 本地 `build dist` 安装包（`out/build/deepseek-harness-win7-0.4.1-alpha.1-win-x64-unsigned.exe`，`502,255,300` 字节，sha256 `132348702a42fef0f3ebe3ccc9ae93f57607d57889fc5e5194b18fbcfded8672`，上游 `0.4.1-alpha.1` @ `c66d0951`）已通过全部构建/打包门禁（`package check` 89 断言 ×2、`win7 graph` 6 链 0 unresolved、1362 PE/13867 导入 0 unhandled、`runcheck` 6/6、`install-check` 干净安装/卸载）以及**真机 Win7 SP1 x64 完整 14/14 `hostprobe`**（`reports/manual/win7-hostprobe-2026-12-29T16-33-31Z`）。0.1.3 本地 `build dist` 安装包（`502,120,722` 字节，sha256 `c53a4003ac3798e852afb22dd62fa849d6e3321f017ad071727a2c84480275a5`）已通过全部构建/打包门禁（`package check` 89 断言 ×2、`win7 graph` 6 链 0 unresolved、1362 PE/13867 导入 0 unhandled、`runcheck` 6/6、`install-check` 干净安装/卸载并断言 `.dsh-win7-install-manifest`）以及**真机 Win7 SP1 x64 完整 14/14 `hostprobe`**（`reports/manual/win7-hostprobe-2026-12-29T12-36-26Z`）。0.1.2 本地 `build dist` 安装包（`502,107,675` 字节，sha256 `fc13faa3f73d0776a2a18c08b6bca3bfa2e287400c476e82b2325d2ffffb9952`）已通过全部构建/打包门禁（`package check` 89 断言 ×2、`win7 graph` 6 链 0 unresolved、1362 PE/13867 导入 0 unhandled、`runcheck` 6/6、`install-check` 干净安装/卸载）以及**真机 Win7 SP1 x64 完整 14/14 `hostprobe`**（`reports/manual/win7-hostprobe-2026-12-28T09-34-20Z`，含新增 `sandbox0` 与增强 `posix`/`terminal`）。上一版 13 步真机矩阵（安装包 `b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8`）在真机 Win7 SP1 x64 上**连续两轮 13/13 全部 PASS**（`reports/manual/win7-hostprobe-2026-12-23T07-38-19Z.{md,json}` 与 `07-41-41Z.{md,json}`，`summary: {"ok":true,"passed":13,"total":13}`，`APP_GONE` 已验证）；0.4.0-rc.1 的 13 步矩阵也于 2026-12-27 通过（`win7-hostprobe-2026-12-27T16-01-38Z`）。

### 本地模型端到端验证（`win7 llmprobe`）与升级/隔离验证（`win7 upgradeprobe`）

针对局域网 OpenAI 兼容模型（默认 `http://192.168.0.112:8080/v1`，模型 `qwen3.8-flash-next-iq3_s`）一键真机测试：

```sh
node tools/cli.mjs win7 llmprobe --base-url http://192.168.0.112:8080/v1 --model qwen3.8-flash-next-iq3_s --installer D:/dsh-win7-out/<安装包>.exe
```

走上游原生 `llm-pi-ai` `openai-completions` 路由 `--patch`（不改产品代码）：干净 `PATH` + 隔离 home（`DSH_WIN7_HOME` 指定测试目录，同时把 `DSH_HOME`/`DSH_AGENTS_HOME` 指到官方哨兵目录验证不被误用）→ 静默安装 → Win7 直连 `/v1/models` → 精确 token 对话 → 模型调用文件工具读随机 canary → 断言哨兵目录未被写入 → 静默卸载完整清理。布尔参数 `--skip-install` / `--keep-installed` 可复用已装目录或保留安装现场。**实测两轮连续全 PASS**（最终安装包 `b41466ba…`）：报告 `win7-llmprobe-2026-12-23T07-44-40Z` 与 `win7-llmprobe-2026-12-23T07-46-02Z`（`summary.ok=true`），两轮 `/v1/models` 均 HTTP 200，精确 token 对话分别为 3,516 ms / 3,603 ms（`DSH_WIN7_LLM_OK`），随机 canary 工具读取 5,127 ms / 3,544 ms，home 隔离 `win7HomeExists=true` 且官方 `DSH_HOME`/`DSH_AGENTS_HOME` 哨兵零触碰（`officialTouched=false`），卸载后 `UNINSTALL_APP_LEFT=False`。

升级与全隔离专用真机验证（`win7 upgradeprobe`）：

```sh
node tools/cli.mjs win7 upgradeprobe \
  --installer D:/dsh-win7-out/deepseek-harness-win7-<版本>-win-x64-unsigned.exe \
  --old-installer <上一个Win7安装包>.exe \
  --base-url http://192.168.0.112:8080/v1 --model qwen3.8-flash-next-iq3_s
```

默认 `--old-installer` 在 `.cache/old-installer-340ec249.exe` 存在时自动取它（不传且文件不在时需显式给 `--old-installer`，或用 `--skip-old` 只跑新包自身的安装/共存/升级/卸载）。布尔参数 `--skip-old`、`--steps a,b`、`--no-stop-on-failure` 可控调试（`cleanup-sentinels` 无论成败最后必跑）。

它通过 SSH 在真 Win7 上依次执行 15 步并每步落盘报告到 `reports/manual/win7-upgradeprobe-<stamp>.{md,json}`：
1. **官方痕迹快照与哨兵**：对 `~/.dsh`、`HKCU`/`HKLM` 的 `dsh` 协议键、官方卸载键与 guid 键、官方 userData（`%APPDATA%\@deepseek-ai\dsh-desktop`）、官方 updater 缓存、官方 `OwnerKey`、用户 `Path` 原始字符串与注册表类型（用 .NET Registry API 保留 `REG_EXPAND_SZ`，绝不用会把类型降成 `REG_SZ` 的写法）以及现有 `.lnk` 快捷方式哈希做前后对比。目标机上原本不存在的官方痕迹会先在确认不存在后创建带标记的模拟哨兵（写入 `owned.json` 记录归属），清理时**只删我们自己创建且哨兵标记仍完好的项**；原本已存在的项全程只读不写。
2. 全新默认 `/S` 安装落到带 `-win7` 后缀的 `...\DeepSeek-Harness-win7`，只注册 `dsh-win7`，不改 `Path` 与任何官方项。
3. 环境变量与 home 隔离：在被测主程序（`ELECTRON_RUN_AS_NODE=1`）里直接 `import()` 打包内 `home-paths` 的 `lib`，并在真实 Cordis `LocalSubprocessRuntime`（`childEnv`）里启动内置 `bash.exe`（base64 回传环境值）验证 `$DSH_HOME`/`$DSH_AGENTS_HOME` 隔离与显式 `env` 覆盖；再用本地模型跑真实 headless 会话（环境 `DSH_HOME`/`DSH_AGENTS_HOME` 故意指向官方哨兵），断言精确 token 输出、会话文件写入 Win7 home、`~/.dsh` 未创建、官方哨兵哈希零变化。 另有 `ambient-registry-env` 步骤临时把持久用户环境变量 `DSH_HOME`/`DSH_AGENTS_HOME` 写入 HKCU 的 `Environment` 键（`finally` 中按原值与类型精确还原），用真实模型会话证明注册表持久官方 `DSH_HOME` 被忽略而落到 `~/.dsh-win7`、显式单进程 `DSH_HOME` 仍生效。
4. PATH 归属与 `dsh-win7` 命令：用内置 `pwsh.exe` 调 `command-path.ps1` 跑 `inspect → install → remove → install`，验证写入的是 Win7 `OwnerKey`、`remove` 后 `Path` 精确还原、官方 `OwnerKey` 不变；保留最后一次 `install` 给后续卸载步骤验证卸载器自动清 PATH。
5. GUI 隔离：计划任务 `/IT` 在 Session 1 跑 `gui_launch.ps1`，验证窗口/渲染器/kit/UCRT 正常、隔离 `userData` 已生成、`dsh-win7` 协议仍指向我们、官方协议与官方 userData 未变，截图回传本地。
6. 升级矩阵：同路径重复静默安装升级；`/D=` 换路径迁移升级；**真实旧安装包 → 新安装包**自定义路径原地升级（含旧版 `OwnerKey` 三值迁移、用户 home 标记保留、随后卸载恢复 `Path` 且不动官方 `OwnerKey`）；**旧版默认路径安装 → 新版默认安装包 `/S`** 沿用已登记路径原地升级且不另建第二份。
7. 最终卸载与官方审计：验证载荷清空、Win7 卸载/登记/协议键清空、`userData` 已清理、卸载器自己把 `Path` 还原到基线、快捷方式与基线逐项一致、官方快照全部一致；最后删除我们创建的模拟哨兵、删除 `<dest>\upgrade-probe` 暂存目录并确认删除。若默认路径目录在安装前就存在，前置检查会拒绝运行而不是碰它。

**实测状态（0.1.4）**：安装包（`502,255,300` 字节，sha256 `132348702a42fef0f3ebe3ccc9ae93f57607d57889fc5e5194b18fbcfded8672`）以 0.1.3 Release 安装包（`7c5469fc…`）为旧包在真机 Win7 SP1 x64 上运行：前 13 步全部 PASS（`preconditions`、`default-install`、`env-isolation`、`ambient-registry-env`、`model-home`、`path-owner`、`gui-isolation`、`repeat-upgrade` `obsoletePayloadGone=True userInsideKept=True junctionTargetKept=True manifest=True stale=0`、`relocate-upgrade`、`uninstall-relocated`、`old-custom-install`、`old-to-new-custom-upgrade` `asarChanged=True newShims=True legacyMigrated=True legacyRestored=True pathKept=True`、`uninstall-upgraded-custom`、`old-default-to-new-default-upgrade` `oldGeneration=modern newInPlaceAtRegisteredPath=True noDuplicateOtherDefault=True`），在 `final-uninstall-audit` 期间测试机 SSH 服务异常断开（TCP 22 无 banner 即断），待主机恢复后补跑完整 15/15。

**实测状态（0.1.3）**：0.1.3 安装包（`502,120,722` 字节，sha256 `c53a4003ac3798e852afb22dd62fa849d6e3321f017ad071727a2c84480275a5`）以真实 0.1.2 安装包（`fc13faa3…`）为旧包在真机 Win7 SP1 x64 上 **15/15 全部 PASS**（`cleanupOk=true`、`stagingRemoved=true`，报告 `win7-upgradeprobe-2026-12-29T12-26-27Z`，模型 `http://192.168.0.112:8080/v1` `deepseek-v4.1-flash-1214`）：`repeat-upgrade` 断言 `obsoletePayloadGone=True userInsideKept=True junctionTargetKept=True manifest=True markerKept=True ownerKept=True pathKept=True stale=0`（旧载荷被移除、安装目录内用户文件/子目录/junction 目标保留、manifest 存在、零 `.old-*`/`.new-*` 残留）；真实 0.1.2（无 manifest）自定义路径原地升级 `asarChanged=True newShims=True keepOk=True legacyMigrated=True legacyRestored=True pathKept=True`；`old-default-to-new-default-upgrade` 以 modern 代旧包在 `-win7` 默认目录原地升级且不产生重复目录；`official-audit.json` 为 `officialBaselineMismatches=[]`、`shortcutsIdenticalToBaseline=true`、`pathRestoredByUninstaller=true`、`win7UserDataClean=true`、`payloadLeft=[]`。另以真实 0.1.2 已安装实例（含 21 个文件的 `.dsh-win7`、86 个文件的 `userData`、安装目录内用户文件/嵌套目录/junction）直接执行 0.1.3 `/S` 原地升级：安装器 exit 0（14.8 s），`userFileKept=True userNestedKept=True junctionIsReparse=True junctionTargetKept=True manifestPresent=True manifestEntries=11507 homeDigestSame=True userDataDigestSame=True locSame=True unSame=True protoSame=True pathSame=True`。

此前 0.1.0 安装包 `b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8`（`502,388,581` 字节）在真机 Win7 上**连续两轮 15/15 全部 PASS**（第 2 轮为默认严格模式），`cleanupOk=true`、`stagingRemoved=true`：报告 `win7-upgradeprobe-2026-12-23T07-26-42Z`（墙钟 325.5 s）与 `win7-upgradeprobe-2026-12-23T07-32-23Z`（341.7 s）；同路径重复升级、换目录迁移升级（旧 PATH 项清除）、真实旧包 `340ec249`→新包升级（legacy `OwnerKey` 三值迁移）、旧带空格默认目录→新 `/S` 原地升级且不另建第二份全部实测通过。`upgrade_probe.ps1` 的旧版阶段现为代际自适应：旧包为 0.1.0（无 shim、带空格旧默认目录）时按 legacy 断言，旧包为 0.1.1+（带 `dsh-win7.cmd` shim、`-win7` 默认目录）时按 modern 断言，因此每个后续版本都能直接拿“上一版安装包”跑完整 15 步。

若 Win7 机器**关机/网络不可达**：`hostprobe` **不会在目标机上创建、修改或删除任何文件**，只做 TCP 端口连接与 SSH BatchMode 探测，把精确证据（时间戳、命令、退出码、`ETIMEDOUT`/`ECONNREFUSED` 等错误码与 stderr）写入 `reports/manual/win7-unreachable-evidence.txt` 并追加到 `win7-reachability-history.log`，以非零码退出（`ok: false, unreachable: true`）。把 Win7 机器开机后再运行 `node tools/cli.mjs win7 hostprobe` 即可执行完整矩阵。

---

### 官方版（VxKex 适配）与我们免 VxKex 版同机共存对比（`win7 coexistprobe`）

在装有 **VxKex-NEXT** 的 Win7 目标机（参考测试机 `azusa@192.168.0.107` 已装于 `C:\Program Files\VxKex`）上，真实对比两类产品同机共存：
- **官方 DeepSeek Harness**：从官方生产固定地址 `https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe` 下载（上传前在构建机本地校验 **Authenticode 签名有效**、签名者为 `Hangzhou DeepSeek Artificial Intelligence Co., Ltd.`、版本 `0.3.0-rc.4`、sha256 `3fecf421897df50603e2a559ca900212b5274d629ab2621dba8c64478a5d2e0f`）。借助目标机已装的 **VxKex-NEXT 原生机制**适配官方安装器与已装官方程序，**绝不修改官方安装目录内或官方 exe PE 的任何字节**：① 安装器与官方主程序均按 VxKex 源码 `KxCfgHlp/kxcfgp.c`/`setcfg.c`（并与目标机上 VxKex 已适配的 `Kimi Code.exe` IFEO 键逐项核对一致）写原生 `IFEO` 根 `UseFilter=1` + `VxKex_<16位HEX>` 子键（`FilterFullPath` 指向目标 exe 完整路径、`VerifierDlls=kexdll.dll`、`GlobalFlag=0x100`、`VerifierFlags=0x80000000`、`KEX_DisableForChild=0`、`KEX_StrongVersionSpoof=0`、`KEX_WinVerSpoof=4` 即 Win10）；② **桌面快捷方式适配**：把 `DeepSeek Harness.lnk` 的目标、工作目录、图标指向官方主程序，并在快捷方式 `Arguments` 写入 Win7 兼容合成参数 `--disable-direct-composition --disable-gpu-compositing`（否则 Electron 44 在 Win7 下 DirectComposition 客户区不绘制、窗口透明）；③ **启动方式用 VxKex 自己的官方启动器 `VxKexLdr.exe`** 传入该桌面快捷方式路径——这正是 VxKex 自己右键菜单 `HKCR\exefile\shell\open_vxkex\command` 注册的程序（`KxCfgHlp/ctxmenu.c` 源码为 `"VxKexLdr.exe" "%1"`），其内部调用 `KexPatchCpiwSubsystemVersionCheck()`（`VxKexLdr/main.c`）绕过 `CreateProcessInternalW` 子系统检查，因为官方 Electron 44 PE 头 `MajorSubsystemVersion=10.0` 直接从未加载 VxKex 的进程 `CreateProcess` 会被 Win7 以 Win32 `193`（`%1 不是有效的 Win32 应用程序`）提前拒绝、IFEO 根本来不及注入。
- **我们的 Win7 版**：默认目录 `...\Programs\DeepSeek-Harness-win7`，安装目录内自包含运行，**不依赖 VxKex**、没有指向我们的 IFEO 项、进程不加载任何 `kexdll.dll` 或 `\VxKex\` 下模块。

```sh
node tools/cli.mjs win7 coexistprobe \
  --installer D:/dsh-win7-out/deepseek-harness-win7-<版本>-win-x64-unsigned.exe \
  --official-installer .cache/official/dsh-latest-windows-x64.exe \
  --old-installer .cache/old-installer-340ec249.exe \
  --base-url http://192.168.0.112:8080/v1 --model qwen3.8-flash-next-iq3_s

# 目标机已装好官方时跳过重新安装官方（仍会重新适配并实测官方快捷方式与 VxKex 启动）：
node tools/cli.mjs win7 coexistprobe --skip-official-install
# 可选慢链路提速：--reuse-installers 在 <dest>\coexist-installer-cache 缓存安装包，仅当远端 certutil SHA-256
# 完全一致时才复用并本地 copy（默认每次全新上传并核对字节数，最严格）。
```

核心验证（9 个功能步骤 + 最后必跑的 `cleanup-coexist-staging`；报告在 `reports/manual/win7-coexistprobe-<stamp>.{md,json}`，截图与基线 JSON 下载到 `win7-coexistprobe-<stamp>-files/`）：
1. 用 VxKex 适配后的官方安装器安装官方（自动尝试安装器 `WinVerSpoof`/`StrongVersionSpoof` 组合并记录生效项；已安装则复用并重适配验证）；官方 `DeepSeek Harness.exe` 写入 VxKex IFEO；桌面快捷方式 `DeepSeek Harness.lnk` 适配指向官方 exe 且 `Arguments` 写入 `--disable-direct-composition --disable-gpu-compositing`；在 Session 1 通过 **VxKex 官方启动器 `VxKexLdr.exe` 拉起该官方桌面快捷方式**（自动尝试少量 `(WinVerSpoof, StrongVersionSpoof)` 组合），直到官方进程加载了 **VxKex 模块（实测 12 个 `C:\Program Files\VxKex\Kex64\` 下模块）且有可见窗口、有渲染进程、客户区真实绘制内容（相对启动前桌面基线的窗口区域像素差 `maxDiffRatio > 0.3`，排除透明穿透假阳性）**；验证 `HKCU\Software\Classes\dsh` 的 `dsh://` 命令指向官方 exe。全程不修改官方安装目录内任何文件。
2. 对运行后的官方状态做基线：官方真实 `~/.dsh` home、官方 `userData`（`%APPDATA%\@deepseek-ai\dsh-desktop` 与 `%APPDATA%\DeepSeek Harness` 两处都记录）、官方主程序与 `app.asar` 哈希、官方卸载/安装登记注册表键、官方 exe 的 IFEO 全部键值、官方桌面快捷方式哈希、用户 `Path` 原始值与类型、官方 `dsh` 协议键。
3. 我们的 Win7 版走默认 `/S` 安装（不传 `/D=`）到 `...\DeepSeek-Harness-win7`：官方上述全量哈希/注册表/`Path` **完全不变**，我们的 exe **没有任何 VxKex IFEO 过滤项**。
4. **持久环境变量隔离实测**：临时把用户环境变量注册表 `HKCU\Environment` 的 `DSH_HOME` 设为**官方真实的 `~/.dsh` home**（`finally` 中按原值与类型精确还原），跑我们的真实本地模型 headless 会话：环境继承的官方 `DSH_HOME` 被忽略（落到 `~/.dsh-win7`），`DSH_WIN7_HOME` 覆盖优先生效，**官方真实 `~/.dsh` 全文件哈希不变**，模型精确 token 输出正确。
5. **同屏共存铁证**：先单独启动我们的 GUI（**直接用 `Start-Process` 打开我们的 `.lnk`，不经任何启动器、不经 VxKex**）并断言未运行的官方 home/userData 哈希逐字节不变；再**同时启动官方（经 `VxKexLdr.exe` + 官方桌面快捷方式）与我们的 GUI（直接经我们的桌面快捷方式）** 同屏并排运行，平铺两窗口避免遮挡并抓两张全屏截图——断言官方主进程有 VxKex 模块加载、窗口有真实绘制内容（`maxDiffRatio > 0.3`），而我们的 GUI 主进程**加载本目录 `win7fixups.dll`、0 个 VxKex 模块且窗口真实绘制内容**；`dsh://` 仍指向官方、`dsh-win7://` 指向我们。随后两个 GUI 都关闭并刷新静默基线。
6. 在官方已安装的情况下做我们**真实旧版 → 新版原地升级**：载荷确实更换、用户标记文件保留、单一 Win7 卸载项，官方完整哈希不变。
7. 完整静默卸载我们的 Win7 版：我们的目录、Win7 卸载/登记/协议键、我们的 `userData`、我们的 `DeepSeek-Harness-win7-updater` 缓存（含安装期缓存的安装包副本）全部清理，`Path` 由卸载器自己还原，官方完整哈希不变；最后**再次通过官方桌面快捷方式（经 `VxKexLdr.exe`）启动官方**，确认卸载我们之后官方仍能在 VxKex 下正常启动并画出窗口。结束时按用户要求**把官方保留安装并带 VxKex 适配后的桌面快捷方式（含适配参数）与 IFEO 留在目标机上**，清理掉测试专用安装器 IFEO 项、临时环境变量值和我们测试生成的真实 `.dsh-win7`/`userData`（仅当测试前原本不存在）。

**实测结果（默认严格模式连续两轮 9/9 全部 PASS）**：报告 `reports/manual/win7-coexistprobe-2026-12-23T08-34-59Z.{md,json}`（墙钟 432.8 s）与 `win7-coexistprobe-2026-12-23T08-43-40Z.{md,json}`（430.3 s），均为最终安装包 sha256 `b41466ba…`，两轮 `summary.ok=true`、`cleanupOk=true`、`stagingRemoved=true`、证据下载全部成功；官方适配两次都在**第 1 个候选 `(WinVerSpoof=4, StrongVersionSpoof=0)`** 一次通过。同屏并排实测指标（两轮数值完全一致）：官方 GUI 主进程 1 个、渲染进程 2 个、可见窗口 1 个、加载 **13 个 VxKex 模块**、客户区像素差 `maxDiffRatio=0.9953`；我们的 Win7 GUI 主进程 1 个、渲染进程 2 个、可见窗口 1 个、**0 个 VxKex 模块**、`win7fixups.dll` 来自自身安装目录、`maxDiffRatio=0.9972`。并排截图与卸载后官方复验截图均已人工目视确认；另用独立 SSH 审计确认目标机终态为：**官方仍安装且保留适配后的快捷方式与 IFEO、`dsh://` 指向官方 exe**，我们的测试安装/卸载键/协议键/真实 `.dsh-win7`/`userData`/updater 缓存/临时环境变量全部清理干净。

## 仓库结构与文档

- `upstream.json`、`patches/series`、`patches/`、`overlay/` — 声明式补丁输入（`10-win7` 运行时补丁 11 个，`20-build` 构建/安装器补丁 4 个，**共 15 个补丁**，9 个 overlay 辅助文件已在 `overlay/ALLOWED_PATHS.json` 声明前缀）。
- `compat/` — `src/win7fixups.c` 与 `tests/kit-smoke.c`（双模式冒烟）。
- `tools/` — 零 npm 运行时依赖的维护 CLI（`node tools/cli.mjs --help` 查看全部子命令）。上游构建统一走隔离 Node 24.22.3 / pnpm 11.28.5。
- `config/` — API 契约（`win7-missing.json`）、排除表、风险面清单与 baseline、运行探针、打包断言、UCRT/VC sha256 清单、工具链 pin、构建配方。
- `tests/` — `tools.test.mjs`（`node:test` 单测，含合成 PE32+ 改写夹具）和 `smoke/win7/`（真机脚本与手工核对清单）。
- 深入文档：
  - [`AGENTS.md`](./AGENTS.md) — 工程硬规则与兼容层规则（改代码前必读）；
  - [`docs/architecture.md`](./docs/architecture.md) — 构建与运行架构、PE 改写细节、各门禁为什么存在；
  - [`docs/win7-compat.md`](./docs/win7-compat.md) — 逐符号 ABI/返回值契约、语义限制、PowerShell 2.0 陷阱、MinGit 对应源码复现方法；
  - [`docs/patch-policy.md`](./docs/patch-policy.md)、[`docs/upstream-sync-runbook.md`](./docs/upstream-sync-runbook.md)；
  - [`docs/adr/0001`..`0005`](./docs/adr/) — 五项架构决策记录；
  - [`CONTRIBUTING.md`](./CONTRIBUTING.md)、[`SECURITY.md`](./SECURITY.md)。

GitHub Actions（`.github/workflows/`）：
- `ci.yml`：快速补丁契约/kit/单测/PS 语法门禁；`app` 完整构建在提交信息含 `[build-app]`、`bump/*` 分支 PR 或手动触发时运行；
- `upstream-sync.yml`：定时或手动检查上游 `master`（或 tag）前进，顺序应用补丁通过后自动开 `bump/*` PR 供人工审查（不直接合入 main）；
- `release.yml`：由 `tools/ci/release-gate.mjs` 门控的「每个状态只构建一次」发布流水线（上游新 GitHub Release / 上游 `master` 新提交 / 我们 `main` 新提交触发；上次真实构建失败后若 `main` 无新提交则全面抑制构建直至 `main` 前进；30 分钟定时轮询 + `main` push + 手动 `workflow_dispatch`，不监听 tag push）。先在 `ubuntu-latest` 跑轻量 `decide` 门控，再在 `windows-2022` 跑 `build-and-release`（`check`、NSIS `dist` 构建、`package check`、`runcheck`、manifest，通过 REST API 创建 `v<补丁版本>+upstream-<上游版本>` tag 发布，成功后立即检查并把仓库 Release 数量清理到最新两份）。需要代理时设置仓库 Actions 变量 `DSH_WIN7_PROXY`。

## 许可证

**MITNC-1.0（`MIT + NO CLAUDE`，SPDX `LicenseRef-MITNC-1.0`）** —— 与 `kimi-code-win7` 同一许可证。`LICENSE` 同时保留 `kimi-code-win7 contributors` 与 `deepseek-harness-win7 contributors` 版权行，并逐字包含第 2 条 NO CLAUDE 排除条款（排除 Anthropic, PBC 及其关联方、人员、爬虫、训练/评测管线对本作品及其实质衍生部分的使用）。

上游 DeepSeek Harness 源码仍为 **MIT**（`LICENSES/UPSTREAM-MIT.txt`，`Copyright (c) 2026 DeepSeek`）。随包第三方运行时各按原许可证（Electron MIT、PowerShell/.NET MIT、Node MIT、CPython PSF-2.0、各 Python wheel 的 BSD/MIT/MIT-CMU/Apache-2.0/PSF-2.0 详见清单表格、MinGit 的 GPL-2.0/GPL-3.0/LGPL/MIT 混合许可及第 6 节对应源码说明、LibreOffice MPL-2.0（包内带 `licenses/` 与 `sources/`）、微软 UCRT/VC 再分发条款、YY-Thunks MIT、libgcc 栈探测例外的 GCC Runtime Library Exception）。完整版本号、sha256 和对应源码 URL 见 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。
