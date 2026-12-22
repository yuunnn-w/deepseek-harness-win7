# deepseek-harness-win7 — DeepSeek Harness 的 Windows 7 兼容补丁项目

> [English](./README.md) | **简体中文**

这是一个参照 [`kimi-code-win7`](https://github.com/yuunnn-w/kimi-code-win7) 模式与许可证构建的 **补丁项目（patch project）**，目标是让 [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) 在**裸装 Windows 7 SP1 x64** 上安装并运行。许可证与 `kimi-code-win7` 完全相同：**MITNC-1.0**（`MIT + NO CLAUDE`，SPDX `LicenseRef-MITNC-1.0`，全文见 [`LICENSE`](./LICENSE)；版权归属与第三方许可见 [`NOTICE`](./NOTICE) 和 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)）。

它**不是把上游源码整个 fork 进仓库**的项目：构建时由「精确 pin 的上游提交 + 增量 `overlay/` 文件 + 按顺序 `git am` 的 `patches/` 补丁序列」确定性地重建工作树，再对打包内二进制做 PE 导入/加载器兼容改写，最终生成内置全部运行环境的 per-user Windows 安装包。

当前上游 pin（`upstream.json`）：`master` 分支提交 **`9e7a0955611d0ce6ad198b8b750cbb90ee1d120b`**（上游包版本 `0.3.0-rc.4`），内嵌 Electron **`44.11.5`**（内置 Node **`24.22.3`**）。

---

## 与官方 DeepSeek Harness 的区别

官方 Windows 版面向 Windows 10/11：Electron 44/Chromium 静态或动态调用 Win8/10 API 与 WinRT 契约，终端依赖 ConPTY（`condrv.sys` 内核驱动），Computer Use 依赖 Win10 19041+ 能力，CPython 3.12 使用 Win8 的 `LoadLibraryExW` 搜索标志及 `Pss*`/`CopyFile2`/`PathCch*` 函数，MSYS2/Node 等还依赖 UCRT 和现代加载器行为。这些在裸 Win7 SP1 上会直接表现为加载失败（`0xC0000135`/`0xC0000139`）、`ERROR_INVALID_PARAMETER` 或 Chromium 启动期 `int3` 崩溃。

| 方面 | 官方 DeepSeek Harness（Windows） | `deepseek-harness-win7`（Win7 SP1 x64） |
| --- | --- | --- |
| 目标机前置环境 | Win10/11，系统自带 UCRT 与新版加载器 | **裸 Win7 SP1 x64（6.1.7601）**。不需要系统预装 Node、Python、Git/Bash、PowerShell 7、.NET 4.8、KB2999226 UCRT、KB2533623 或 VxKex |
| PowerShell | 从系统 Program Files / PATH 查找 pwsh | **只内置一份**便携版 PowerShell **7.2.24 LTS** 在 `resources/runtime/pwsh/`（保持微软签名原字节与自带 UCRT）。**绝不通过 MSI 再装一套系统 pwsh**，不占两套空间、不需要管理员权限。7.2 LTS 是上游支持 Win7 的最高 PowerShell 线（7.3+ 的 .NET 7+ 上游已移除 Win7 支持） |
| Bash / coreutils / Git | 系统 Git Bash / 环境 | 内置**最新 Git for Windows MinGit 2.56.1.2** 到 `resources/runtime/posix/`：**bash 5.3.20**、coreutils **9.0**、sed **4.10**、grep **3.12**、awk **5.4.2**、git **2.56.1**。绝不为了 Win7 降成 bash 5.2/coreutils 8.32 这类旧版本拖累 Agent 工作 |
| Node 与 Python | 上游锁定下载 | 上游锁定的 **Node 24.22.3** 与 **CPython 3.12.14** 及锁定 wheel（numpy 2.3.5、pandas 3.0.1、Pillow 12.3.0、lxml 6.1.3、python-docx/pptx、openpyxl、XlsxWriter、pypdf 等）内置在 `resources/runtime/primary-runtime/`，经 PE 改写并配内置 UCRT/VC 运行库 |
| 兼容层 | 无（直接调系统 API） | 安装目录内置 `win7fixups.dll`（`-nostdlib` 零 UCRT 依赖的 C 实现）+ 完整 `api-ms-*.dll` 前转 DLL + PE 导入改写（`relink` / `shimimports` / `staticOrdinals`）+ 经过验证的 Chromium 二进制补丁点，全部**随安装目录自包含** |
| 对系统的改动与注入 | 官方安装器 | **默认 per-user 安装、无需 UAC 提权；绝不写 `System32`/`SysWOW64`；无 IFEO 劫持、无 AppInit、无 DLL 注入、运行不依赖 VxKex**。卸载干净 |
| 交互式伪终端 | `node-pty` ConPTY | Win10 以下内核走**管道伪终端 `PipeTerminalHandle`**（Win7 没有 `condrv.sys` 驱动，用户态无法伪造）。支持交互输入输出与进程树终止；不提供屏幕缓冲 API，活动状态如实报告而不伪装 |
| Computer Use（Windows CUA） | 在支持的 Win10 19041+ 机器开启 | **在 Win7 干净禁用**（`cua.patch.yml` 的 `disabled` + `DSH_WIN7_COMPAT=1`）。原因：上游自己的 `dsh-cua-windows` 二进制硬编码要求 `Windows 10 build 19041 or later` 并在真机 Win7 打印 `UNSUPPORTED` 后退出（真机实测）。其余 Agent 工具照常可用 |
| 自动更新与用户数据 | 官方更新源、默认 `~/.dsh`、协议 `dsh://` | **关闭官方自动更新**（防止官方更新器把打过 Win7 PE 补丁的二进制覆盖成 Win10 版）。独立身份：主程序 `DeepSeek Harness Win7.exe`、`appId` `dev.deepseek-harness-win7.app`、协议 `dsh-win7`、默认 `DSH_HOME` **`~/.dsh-win7`**（显式设置的 `DSH_HOME` 始终优先） |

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
  - `dsh.cmd`（顶层命令行入口，转发到 `resources\runtime\cli\bin\dsh.cmd`）；
  - 根目录和 `resources\win7-kit\` 下的 `win7fixups.dll`、`api-ms-*.dll` 前转、`ucrtbase.dll`/`api-ms-win-crt-*`、VC 运行库；
  - `resources\runtime\pwsh\`（唯一的便携 PowerShell 7.2.24）、`resources\runtime\posix\`（bash/git/coreutils）、`resources\runtime\primary-runtime\`（Node 24.22.3 + CPython 3.12.14 + pnpm）；
  - Electron `LICENSE.electron.txt`/`LICENSES.chromium.html`、上游汇总第三方声明 `UPSTREAM-THIRD_PARTY_NOTICES.txt`（根目录与 `resources/win7-kit/` 各一份）、PowerShell 的 `LICENSE.txt`/`ThirdPartyNotices.txt`、CPython 的 `LICENSE.txt`、MinGit 的 `LICENSE.txt` 与 `usr/share/licenses/`、LibreOffice 的 `licenses/` 与 `sources/`。

> 本地构建产物未做代码签名（文件名含 `-unsigned`）。Windows SmartScreen 首次运行可能提示未知发布者；你可以核对文件 sha256 或直接从源码按下面步骤构建。

### 图形界面安装（推荐）

1. 双击 `deepseek-harness-win7-...exe` 安装包。
2. 默认 **per-user 安装**（`asInvoker`，**不需要管理员权限**）。选择你有写权限的目录；建议路径较短且不含空格（方便命令行和 NSIS `/D=` 使用）。
3. 从开始菜单或运行 `<install>\DeepSeek Harness Win7.exe` 启动 **DeepSeek Harness Win7**。
   - 默认数据目录是 `%USERPROFILE%\.dsh-win7`（与官方版默认的 `~/.dsh` 隔离，不会互相污染配置/会话）。如需自定义 Harness home，在启动前设置环境变量 `DSH_HOME`（显式设置始终生效）。
   - 模型 API Key 和设置方式与上游 DeepSeek Harness 相同。

### 静默安装与卸载

上游自定义 NSIS 安装器有严格约束（见上游 `tests/windows-installer-smoke.ps1`）：

```bat
REM 静默安装到无空格路径的目录（/D= 必须放最后、不加引号）：
deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe /S /D=D:\Tools\dsh-win7
```

- 退出码 **0**：成功。
- 退出码 **2**（上游设计如此）：传了 `/allusers`（拒绝，只支持 per-user）、目标目录是**非空的外部目录**、或目标应用**正在运行中**。安装前先关闭运行中的程序。
- 静默卸载：
  ```bat
  "D:\Tools\dsh-win7\Uninstall DeepSeek Harness Win7.exe" /S
  ```
  卸载器清理安装文件和卸载注册表项，并优先用包内 `pwsh` 做清理（若已删掉则回退系统 `powershell.exe`）。`~/.dsh-win7` 下的用户数据保留由你自己决定是否删除。

### 命令行（`dsh`）与 Web UI

用 `<install>\dsh.cmd`（或 `resources\runtime\cli\bin\dsh.cmd`）。它通过 `ELECTRON_RUN_AS_NODE=1` 调用安装目录内的 `DeepSeek Harness Win7.exe` 加载 `app.asar` 内的 CLI，**完全不依赖系统 PATH 上有没有 `node.exe`**。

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

---

## 真机 Windows 7 验证（`win7 hostprobe`）

真机验证是可重复的一键命令，不靠手工笔记。默认连接参数（可用环境变量覆盖）：

- `WIN7_HOST` = `192.168.0.107`、`WIN7_USER` = `azusa`（或 `WIN7_HOST=azusa@192.168.0.107`）、`WIN7_PORT` = `22`；
- `WIN7_DEST` = `D:\Code\deepseek-harness-win7-test`（强制要求位于 `D:\Code\` 下且**不含空格**，由 `tools/win7/hostprobe.mjs` 检查）。

```sh
# 全流程：连通性检查 -> 上传安装包/kit/脚本 -> 跑 13 个步骤 -> 增量写报告：
node tools/cli.mjs win7 hostprobe --installer D:/dsh-win7-out/<安装包>.exe

# 只重跑部分步骤（不重传几百 MB 安装包；加 --with-push 会先重传最新脚本）：
node tools/cli.mjs win7 hostprobe --steps node,python,pwsh,web
node tools/cli.mjs win7 hostprobe --step python --with-push

# 只做连通性检查：
node tools/cli.mjs win7 hostprobe reachability
```

### 如何在不卸载测试机软件的前提下证明「零预装裸机可用」

- 每个被测子进程启动时环境块里 `PATH` **只给 `C:\Windows\System32;C:\Windows`**（绝不含测试机已装的 Git、Python、PowerShell 7、Node 目录），并把 `APPDATA`/`LOCALAPPDATA`/`USERPROFILE`/`TEMP`/`HOME`/`DSH_HOME` 隔离到 `<WIN7_DEST>` 内，因此借不到测试机预装的软件，也不污染你的个人账户数据。
- `preconditions` 检查 OS 版本 `6.1.7601` SP1、注册表 IFEO 里我们的可执行文件名没有被设 `Debugger` 或 `UseFilter`（排除 VxKex 接管）、当前 PowerShell 进程里没有任何 `kexdll`/`verifier`/`kxcryp` 模块。
- 用**进程实际加载的模块路径**证明内置运行库生效（而不是只看“能跑”）：Node/Electron 在进程内用 `process.report.getReport().sharedObjects`，Python 由 PowerShell 在子进程存活窗口期调 `Process.Modules`，pwsh 在自身进程内枚举模块 —— 断言 `win7fixups.dll` 和 `ucrtbase.dll` 都来自**安装目录内**，并在 Win7 上明确要求**没有从 `C:\Windows\System32\ucrtbase.dll` 加载 UCRT**（绝不靠删 `System32` 文件做测试）。
- GUI 在 **Session 1 交互会话**启动：SSH 默认在不可交互的 Session 0，所以通过一次性计划任务（`/IT` + `schtasks /Run`）把 `gui_launch.ps1` 投送到登录用户的桌面会话执行。检查可见顶层窗口（`EnumWindows`）、窗口响应状态（`.Responding`）、主/renderer 进程在 40 秒内持续存活、模块来源，并抓两张桌面截图回传到本地 `reports/manual/win7-hostprobe-<stamp>-shots/`。
- 13 个步骤覆盖：前置环境核查、真实 `/S /D=` 静默安装、kit-smoke 双模式（在真 Win7 上前转 DLL 是从磁盘真加载的，Win10/11 上测不到这一点！）、Node 与 Electron-as-Node（`node:sqlite`、koffi FFI 调用 `GetCurrentProcessId`、UCRT/kit 模块来源）、Python 完整探针（`os.getppid`、`CopyFile2`、`AddDllDirectory` LIFO/移除恢复 + `ctypes` 裸名加载、numpy/pandas/PIL/lxml/docx/xlsx/pptx/sqlite/ssl/lzma）、内置 pwsh 版本与 UCRT 来源、bash 5.3 管道工具与 git 提交、`libreoffice-kit` 官方 CLI 的 docx→pdf 转换（验证 `%PDF` 头与体积）、真实 `LocalSubprocessRuntime` 管道终端会话、`dsh.cmd --version` 与 `web --help`、`dsh web` 本地 HTTP 200 HTML 响应、Session 1 GUI + 截图、静默卸载清理验证。
- 报告写入 `reports/manual/win7-hostprobe-<stamp>.md` 和 `.json`，**每跑完一步立即落盘** —— 就算 Win7 机器中途突然断电，已验证的结果也不会丢。

若 Win7 机器**关机/网络不可达**：`hostprobe` **不会在目标机上创建、修改或删除任何文件**，只做 TCP 端口连接与 SSH BatchMode 探测，把精确证据（时间戳、命令、退出码、`ETIMEDOUT`/`ECONNREFUSED` 等错误码与 stderr）写入 `reports/manual/win7-unreachable-evidence.txt` 并追加到 `win7-reachability-history.log`，以非零码退出（`ok: false, unreachable: true`）。把 Win7 机器开机后再运行 `node tools/cli.mjs win7 hostprobe` 即可执行完整矩阵。

---

## 仓库结构与文档

- `upstream.json`、`patches/series`、`patches/`、`overlay/` — 声明式补丁输入（`10-win7` 运行时补丁 7 个，`20-build` 构建/安装器补丁 3 个，7 个 overlay 辅助文件已在 `overlay/ALLOWED_PATHS.json` 声明前缀）。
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
- `release.yml`：手动或 `v*` tag 触发完整 `dist`/`app` 构建与包门禁，产出安装包、发布说明和 GitHub Release 资产。需要代理时设置仓库 Actions 变量 `DSH_WIN7_PROXY`。

## 许可证

**MITNC-1.0（`MIT + NO CLAUDE`，SPDX `LicenseRef-MITNC-1.0`）** —— 与 `kimi-code-win7` 同一许可证。`LICENSE` 同时保留 `kimi-code-win7 contributors` 与 `deepseek-harness-win7 contributors` 版权行，并逐字包含第 2 条 NO CLAUDE 排除条款（排除 Anthropic, PBC 及其关联方、人员、爬虫、训练/评测管线对本作品及其实质衍生部分的使用）。

上游 DeepSeek Harness 源码仍为 **MIT**（`LICENSES/UPSTREAM-MIT.txt`，`Copyright (c) 2026 DeepSeek`）。随包第三方运行时各按原许可证（Electron MIT、PowerShell/.NET MIT、Node MIT、CPython PSF-2.0、各 Python wheel 的 BSD/MIT/MIT-CMU/Apache-2.0/PSF-2.0 详见清单表格、MinGit 的 GPL-2.0/GPL-3.0/LGPL/MIT 混合许可及第 6 节对应源码说明、LibreOffice MPL-2.0（包内带 `licenses/` 与 `sources/`）、微软 UCRT/VC 再分发条款、YY-Thunks MIT、libgcc 栈探测例外的 GCC Runtime Library Exception）。完整版本号、sha256 和对应源码 URL 见 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。
