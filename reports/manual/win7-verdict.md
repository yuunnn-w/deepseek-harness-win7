# Windows 7 兼容性验证结论（deepseek-harness-win7）

本文件记录最终补丁集（上游 pin `9e7a0955611d0ce6ad198b8b750cbb90ee1d120b`，上游版本 `0.3.0-rc.4`，Electron `44.11.5`）对应的验证结论。`tools/release/prepare.mjs` 会提取下方 `## 当前结论` 段落写入 `dist/release-notes.md`。

## 当前结论

**最终 Windows 7 安装包已在真实 Windows 7 SP1 x64（`6.1.7601`）机器（`azusa@192.168.0.107:22`，测试目录 `D:\Code\deepseek-harness-win7-test`）连续两次独立通过完整官方 13 步 `win7 hostprobe` 矩阵（每次都是干净静默安装 → 全部运行时/CLI/Web/GUI 验证 → 完整静默卸载，每轮 13/13 全部 PASS、进程退出码 0）。** 第一份实测报告为 `reports/manual/win7-hostprobe-2026-12-23T03-11-00Z.md` / `.json`（`summary: {"ok":true,"passed":13,"total":13}`）；确认第一轮卸载把 `<Root>\app` 完整删空（远端实测 `APP_GONE`）后，紧接着在同一台真机用**同一个安装包**运行第二遍完整官方矩阵，第二份报告 `reports/manual/win7-hostprobe-2026-12-23T03-21-23Z.md` / `.json` 同样 `{"ok":true,"passed":13,"total":13}`（验证了卸载后从零重装的幂等与可重复性）。两份报告内 `installerSha256` 均与构建机磁盘安装包 sha256 完全一致，两轮的 GUI 截图（分别在 `reports/manual/win7-hostprobe-2026-12-23T03-11-00Z-shots/` 和 `win7-hostprobe-2026-12-23T03-21-23Z-shots/`）均已人工目视确认窗口真实渲染正常（无黑屏、无错误弹窗，完整显示上游欢迎页 logo、标题与「登录 / 添加 API Key」按钮）。最终安装包为 `deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe`（**502,444,493 字节 / 479.17 MiB**，SHA-256 **`340ec249bff927274d4ce115e1bc254be13dda9f95da3fefa4ba49f61cd4abf7`**，位于构建机 `D:\dsh-win7-out\`）。

验证在干净环境下进行：所有测试子进程 `PATH` 仅为 `C:\Windows\System32;C:\Windows`，`APPDATA`/`LOCALAPPDATA`/`USERPROFILE`/`TEMP`/`DSH_HOME` 均隔离在 `<Root>` 下的独立测试目录；`preconditions` 实测 `ifeoHits=0 selfKex=0`（目标机虽有 VxKex，但其 `bash.exe`/`pwsh.exe` IFEO 为 `UseFilter=1` 按路径过滤规则，`FilterFullPath` 指向其他软件目录，对本安装目录不生效，且所有运行时进程模块/`sharedObjects` 检查均确认 **0 个 VxKex/verifier 模块**）。测试全程无管理员/UAC（per-user 安装），未写入 `System32`，未安装任何系统级 Node/Python/Git/pwsh/.NET 4.8/UCRT/VC redist，未依赖系统 VxKex 注入。卸载步骤实测 **完全清理干净**：`uninstallExit=0 mainExeGone=True regLeft=0 protocolKeyLeft=False targetDirLeft=False`。

**本地 OpenAI 兼容模型端到端实测（用户提供的局域网模型 `http://192.168.0.112:8080/v1`，模型 `qwen3.8-flash-next-iq3_s`）亦在真机 Win7 连续两轮全过。** 通过上游 `llm-pi-ai` 原生 `openai-completions` 路由以 `dsh --profile headless --patch <yml>` 方式接入（不修改产品代码、不伪造 provider，模型 ID 与服务 URL 原样使用）：每轮均先静默安装最终安装包（rc=0），然后在 Win7 上以干净 `PATH=C:\Windows\System32;C:\Windows` 与隔离 `DSH_HOME` 完成「Win7 直连 `/v1/models` HTTP 200（模型 ID 匹配）→ headless 精确 token 对话返回 `DSH_WIN7_LLM_OK` → 模型主动调用 harness 文件工具读取一个随机 canary 文件并把结果传回本地模型、最终 stdout 精确等于随机 canary（该随机串从未出现在 prompt 中，证明真实工具执行而非模型猜测）→ 静默卸载完整清理（`UNINSTALL_APP_LEFT=False`）」。两份报告 `reports/manual/win7-llmprobe-2026-12-23T03-35-15Z.md` 与 `win7-llmprobe-2026-12-23T03-37-52Z.md` 均为 `summary: {"ok":true}`（一键复跑命令见下方第五节）。

构建机侧该最终安装包同样通过全部非真机门禁：上游 `run-gates` 与 `smoke-packaged-runtime`（含外部插件路由/安装、Office 技能、DOCX/XLSX/PPTX 转 PDF/渲染/重算）通过；`package check`（解包目录与静默安装目录各 **82 项断言全过**）、6 入口 `win7 graph`（**0 unresolved**）、严格导入审计（**1410 个 PE、14175 条导入、0 unhandled**）、kit/前转 DLL 全包字节一致（**26 个名称全部一致**）、`runcheck`（**6/6 通过**）、宿主静默 per-user 安装与卸载全部通过。历史上机器关机时段保留的离线不可达证据（`win7-unreachable-evidence.txt`、`win7-connectivity-multiprobe.txt`、`win7-reachability-history.log`）以及本轮真机迭代过程中修复各根因的中间报告（`00-20-47`、`00-24-02`、`01-00-44`、`02-40-59`）均如实保留在 `reports/manual/`，供完整审计追溯。

## 一、最终交付产物与指纹

- 安装包路径（构建机）：`D:\dsh-win7-out\deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe`
- 大小：`502,444,493` 字节（`479.17` MiB）；`.blockmap` 同步生成。
- SHA-256：`340ec249bff927274d4ce115e1bc254be13dda9f95da3fefa4ba49f61cd4abf7`（与最终真机报告 JSON `installerSha256` 逐字符一致）。
- 免安装解包目录（构建机）：`D:\dsh-win7-out\win-unpacked\`（共 `10,477` 个文件、`1,650,328,760` 字节；指纹清单 `reports/package-manifest.json` 由 `node tools/cli.mjs package manifest write` 生成）。
- 上游与 pin：`upstream.json` `tracking.pin: "master"`、`tracking.commit: "9e7a0955611d0ce6ad198b8b750cbb90ee1d120b"`（上游包版本 `0.3.0-rc.4`）。
- 补丁序列：`patches/series` 10 条（`10-win7/0001`–`0007`、`20-build/0001`–`0003`）+ 1 个 overlay 基础提交（7 个 overlay `.ts` 文件，均在 `overlay/ALLOWED_PATHS.json` 声明）。补丁可重复顺序应用、幂等可校验（`patch verify` 10 exact，`check` 顺序 `git am` 10/10）。
- 兼容层：kit 共 `26` 个 DLL（`win7fixups.dll` 自研 C 实现 + 25 个完整 `api-ms-*` 前转 DLL）；`win7fixups.dll` 共 `1282` 个导出（含 `1165` 个对 Win7 原生宿主函数的前转导出与 `1` 个序数导出及 C 实现）。所有 `api-ms-*`/`ext-ms-*` 前转与 `win7fixups.dll` 在包内逐字节一致（`package check` 强制校验）。
- 随包许可文本：根目录 `LICENSE.electron.txt`、`LICENSES.chromium.html`、`UPSTREAM-THIRD_PARTY_NOTICES.txt`（30,469 字节，上游 npm 汇总声明）、`DSH-WIN7-THIRD_PARTY_NOTICES.txt`（46,277 字节，本补丁项目完整第三方声明，含 **YY-Thunks MIT 全文（`Copyright (c) 2018 Chuyu-Team`）、GCC Runtime Library Exception v3.1 全文、MinGW-w64 runtime notices 全文**，根目录与 `resources/win7-kit/` 各一份且由 `package check` 强制断言）；PowerShell `LICENSE.txt`/`ThirdPartyNotices.txt`、CPython `LICENSE.txt`、MinGit `LICENSE.txt`/`COPYING.GPL-3.0.txt`/`usr/share/licenses/`、LibreOffice `licenses/`/`sources/`。项目许可证为与 `kimi-code-win7` 一致的 **MITNC-1.0**（`LICENSE` 含两个版权行与逐字 Section 2 NO CLAUDE），上游代码保留 MIT（`LICENSES/UPSTREAM-MIT.txt`）。

## 二、构建主机已实测通过的验证（均可复现）

1. **补丁与序列可重现性**：
   - `node tools/cli.mjs patch reroll` 后 `patch lint`：`10 series entries, 0 errors, 0 warnings`。
   - `node tools/cli.mjs patch verify --fetch=false --report-only`：单独打到 pin 上 **10 exact, 0 need 3way, 0 conflict**（`cli.mjs` 已修复 `--fetch=false` 布尔解析，离线不联网）。
   - `node tools/cli.mjs check`：**4/4 steps passed**（含顺序 `git am --3way` 10/10、overlay 规则、API 表与风险面基线、`win7 symbols` 115 行对照 6.1/6.2/10.0 导出表零矛盾）；`overlay check`：`7 files, 0 errors`。
2. **维护工具与合成 PE 单测**：`node --test "tests/**/*.test.mjs"`：**26/26 通过**（含 PE32/PE32+ 导出目录偏移与畸形 `nFunctions` 边界、`win7 graph` 同名精确入口解析、`nodeskip` Node 平台检查分支精确改写/幂等/缺失拒绝、`lowerSubsystemBuffer` 只降 OS/子系统版本不抬升低版本不动 `ImageVersion`、`runcheck` 非零退出码判定、`isVenvTemplatePath` 与 delay-only 导入区分、overlay `bootstrapWin7ProcessEnv` 严格 no-op 与 `NODE_SKIP_PLATFORM_CHECK` 注入、PS 探针 PS2 静态契约）。
3. **兼容层构建与双模式语义冒烟**：`kit build` 自验 26 个 DLL 通过（kit 无 CRT 导入、导入全部 Win7 6.1 可满足）；`kit smoke` 在默认委托模式（真正调用 Win11 `kernelbase.dll`/`user32.dll` 系统导出）与 `DSH_WIN7_KIT_EMULATE_ONLY=1` 模拟模式下 **均 `exit=0`**（覆盖 `WaitOnAddress`、时钟、`ProcessPrng`、栈限制、HSTRING/RoInitialize、`GetHostNameW`、缓解策略、`DuplicateHandle` 守卫、`UpdateProcThreadAttribute`、class 58 句柄枚举、`PathCchSkipRoot` 20 行精确 OS 契约矩阵与 `PathCchCombineEx` 原地别名/`..` 归一化/小缓冲错误、`CopyFile2` 及取消、`Pss*`、`AddDllDirectory`+`LoadLibraryExW` LIFO 加载、`SetThreadDpiAwarenessContext` 非空上下文令牌与 `NULL` 失败契约、XState 5 函数、`RoOriginateLanguageException`）。
4. **上游完整编译门禁**：`pnpm run build --profile local`（隔离 Node 24.22.3 + pnpm 11.28.5）**`run-gates` 全过（11/11）**。
5. **上游打包期运行时冒烟（`package-target` 内部自动执行并通过）**：
   - `runtime:smoke`（staging 目录）与 `smoke-packaged-runtime`（打包后的 `win-unpacked`）均通过：运行时描述符 sha256 校验、Electron-as-Node 原生模块加载（`koffi`/`sharp`/`html`/`pty`/`pnpm`/`grep`/`glob` 全 true）、CLI 离线插件安装/移除、外部冒烟插件安装及 `/desktop-smoke` HTTP 路由与在线安装、Office 技能加载、**DOCX/XLSX/PPTX → PDF、图像渲染、转换与重算全部通过**（运行在我们补丁后的 `libreoffice-kit` 回退清理逻辑上，宿主 smoke 也验证了上游 `rm` 主路径零破坏）。
6. **包内容与二进制门禁**：
   - `package check`：解包目录 `D:/dsh-win7-out/win-unpacked` 与静默安装后的目录 `.cache/ic` **各 82 项断言全部通过**。
   - `win7 graph`（多入口精确路径闭包）：主 exe（3 镜像）、`node.exe`（2 镜像）、`python.exe`（24 镜像）、`bash.exe`（3 镜像）、`git.exe`（17 镜像）、`dsoffice.exe`（30 镜像）**6 链全部 0 unresolved**（解包目录与安装目录均通过）。
   - 严格导入审计 `collectImports`：**1410 个 PE、14175 条导入、0 unhandled**；`win7 imports --dir D:/dsh-win7-out/win-unpacked` 门禁退出码 0。
   - kit 一致性：26 个 kit/前转名称全包逐字节 sha256 一致（`true`）；`runtime/pwsh/` 保持官方便携原字节（其自带微软 `api-ms-*` DLL 未被改动）。
   - x86 NSIS 安装器辅助 `window-frame.dll`：PE32 x86、GUI 子系统、版本 **6.1**，实测 **251 个导入条目对 Win7 6.1 导出表 0 缺失函数**、无 CRT/UCRT 导入（VS2022 `/MT` 编译 + `YY_Thunks_for_Win7.obj` 静态链接 + `/SUBSYSTEM:WINDOWS,6.01`）；内嵌 `extract.h`/`restart-status.h` 对 Win10 `PROC_THREAD_ATTRIBUTE_JOB_LIST` 的 Win7 `CREATE_SUSPENDED`+Job 回退、`uninstall-data.h`/`uninstall-report.h` 快照枚举删除修复均已随包生效。
7. **非 GUI 运行探针（`runcheck`，中性 cwd）**：解包目录与已安装目录均 **6/6 通过**（主程序 Electron-as-Node `24.22.3`、`node.exe` 24.22.3 + sqlite、`python.exe` numpy 2.3.5 / pandas 3.0.1、`bash.exe` 5.3.20(1)-release、`git` 2.56.1.windows.2、`pwsh` 7.2.24）。
8. **静默安装与卸载实测（`package install-check`）**：安装包以 `/S /D=` per-user 静默安装（无 UAC，退出码 0），对已安装目录跑 `package check`（82 项全过）与 `runcheck`（6/6），随后静默卸载退出码 0、主程序移除（说明：该离线门禁本身只断言主 exe 移除并自行清理剩余目录；**完整整树卸载由真机 `hostprobe` 的 `uninstall` 步骤独立严格验证并 PASS**）。

## 三、真机 Windows 7 SP1 x64 完整验证结果（连续两轮 13/13 PASS）

### 第二轮（卸载后干净重装重复性验证）

第二轮官方完整报告：`reports/manual/win7-hostprobe-2026-12-23T03-21-23Z.md` / `.json`（运行前已确认 `<Root>\app` 不存在）。`summary: {"ok":true,"passed":13,"total":13}`，13 步全过（括号内为各步实测耗时 ms）：`preconditions`（711，PASS）、`install`（16,083，PASS，`missing=0`）、`kit-smoke`（993）、`node`（925）、`python`（6,749）、`pwsh`（964）、`posix`（904）、`office`（1,415，`convertExit=0 pdfBytes=32906`）、`terminal`（7,340，`termOk=True`）、`cli`（2,862）、`web`（7,183，`http=200`）、`gui`（45,924，`mainAlive=True maxRenderers=2 visibleWindows=1 kitOk=True ucrtOk=True`）、`uninstall`（4,326，完整清理）。第二轮 GUI 截图 `win7-hostprobe-2026-12-23T03-21-23Z-shots/gui-shot-1.png` 也已人工目视确认与首轮一致的正常欢迎页渲染。

### 第一轮（13/13 基准报告明细）

最终真机首轮报告：`reports/manual/win7-hostprobe-2026-12-23T03-11-00Z.md` / `.json`（全矩阵墙钟约 180.6 秒含 kit 编译与安装包上传，步骤执行累计约 135 秒）。13 步实测明细（`detail` 与 `elapsedMs` 均取自报告原文）：

| 步骤 | 结果 | 耗时 (ms) | 实测判定信息（detail） |
| --- | --- | ---: | --- |
| `preconditions` | PASS | 755 | `OS=6.1.7601 SP=1 arch=AMD64 ifeoHits=0 selfKex=0`（过滤态 `filteredIfeoOutsideInstall` 仅记录不判负） |
| `install` | PASS | 14300 | `missing=0 uninstallKey=HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\e0f68cf3-0f6d-54ca-ae26-44167b38c760`（15 项关键文件全部存在，卸载注册项已建立） |
| `kit-smoke` | PASS | 1196 | `delegation=True emulation=True`（Win7 上真实加载本地 `api-ms-*` 前转 DLL 与 kit，两种模式语义全过） |
| `node` | PASS | 875 | `node=True electronNode=True`（`node.exe` 24.22.3 与主程序 Electron-as-Node 24.22.3 双过：`node:sqlite`=42、`koffi` FFI `GetCurrentProcessId` 精确匹配、`win7fixups.dll` 来自安装目录、无安装目录外 `ucrtbase`、0 VxKex 模块） |
| `python` | PASS | 5614 | `exit=0 ucrtFromInstall=True kitLoaded=True`（`-I` 隔离模式 + 干净 PATH；numpy 2.3.5/pandas 3.0.1/Pillow/lxml/docx/openpyxl/pptx/sqlite3/lzma/ssl、`CopyFile2`、`AddDllDirectory` LIFO 全部通过，UCRT 与 kit 均从安装目录加载） |
| `pwsh` | PASS | 989 | `exit=0 pwshOk=True`（便携 `pwsh` 7.2.24、自身 UCRT 来自安装目录、进程内 `kexModules=[]`） |
| `posix` | PASS | 912 | `bash=True ver=5.3.20(1)-release git=True`（bash 5.3.20、coreutils 9.0 管道、`awk`/`sed`/`grep` 精确输出、`git init/add/commit/log` 全过） |
| `office` | PASS | 1416 | `capabilitiesExit=0 convertExit=0 pdfBytes=32906`（上游 `libreoffice-kit` CLI 真实转换 DOCX → 32,906 字节 `%PDF` 文件且清理成功） |
| `terminal` | PASS | 7342 | `exit=0 termOk=True`（通过打包 `app.asar` 内真实 `LocalSubprocessRuntime` 在 Win7 自动选 `PipeTerminalSession` 驱动内置 bash 5.3，`PIPE_MARK_42` 交互往返与 `terminate`/`done` 结算正常） |
| `cli` | PASS | 2859 | `versionExit=0 webHelpExit=0 flagsFound=True`（`dsh.cmd --version` 与 `web --help` 干净 PATH 下正常，`--no-open`/`--port` 帮助项存在） |
| `web` | PASS | 7160 | `http=200 htmlOk=True`（`dsh web` 真实监听 loopback，token URL `303` 设 cookie 跳转后经共享 `CookieContainer` 取得 HTTP 200 HTML，随后只清理测试进程树） |
| `gui` | PASS | 46032 | `mainAlive=True maxRenderers=2 visibleWindows=1 kitOk=True ucrtOk=True`（交互 Session 1 计划任务启动，窗口类 `Chrome_WidgetWin_1` 标题 `DeepSeek Harness`，40 秒持续响应，`win7fixups.dll` 来自安装目录，无越界 UCRT，0 VxKex 模块） |
| `uninstall` | PASS | 4309 | `uninstallExit=0 mainExeGone=True regLeft=0 protocolKeyLeft=False targetDirLeft=False`（主程序、卸载注册项、`dsh-win7` 协议键与整个 `<Root>\app` 安装目录全部移除） |

### GUI 截图人工目视确认

- 本地截图路径：
  - `reports/manual/win7-hostprobe-2026-12-23T03-11-00Z-shots/gui-shot-1.png`（约第 24 秒截取）
  - `reports/manual/win7-hostprobe-2026-12-23T03-11-00Z-shots/gui-shot-2.png`（约第 38 秒截取）
- 人工目视结论：两张图均显示真实 **Windows 7 Aero 桌面**（蓝色默认壁纸、桌面图标、底部任务栏与时间 `11:13 2026/12/23`）；`DeepSeek Harness` 窗口正常居中显示并获得任务栏激活高亮；窗口内完整渲染上游首次运行欢迎界面——顶部 `deepseek HARNESS` 标识、居中大标题 `DeepSeek Harness`、黑色 `登录` 按钮与白色 `添加 API Key` 按钮，文字清晰锐利；无黑屏、无白屏、无崩溃或错误对话框，整个采样周期进程保持响应。注：首次运行未登录界面背景为灰色调属于上游正常遮罩/主题样式，非渲染异常。

### 本地 OpenAI 兼容模型实测（`win7 llmprobe`，连续两轮全 PASS）

测试命令（项目内正式可复用命令，对应 `tools/win7/llmprobe.mjs` 与 `tests/smoke/win7/llm_probe_driver.cjs`）：
```sh
node tools/cli.mjs win7 llmprobe --base-url http://192.168.0.112:8080/v1 --model qwen3.8-flash-next-iq3_s \
  --installer D:/dsh-win7-out/deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe
```

随仓库另附可直接编辑使用的示例补丁文件 `examples/local-openai.patch.yml`（用户在 Win7 安装后执行 `set LOCAL_QWEN_API_KEY=local-dummy` 与 `set NO_PROXY=192.168.0.112,127.0.0.1,localhost` 即可通过 `dsh.cmd --profile headless --patch <该文件> --approval-policy never "<任务>"` 手工使用本地模型）。工作原理（全部使用上游公开机制与同一最终安装包 sha256 `340ec249…`）：
- 生成 `--patch` YAML：在 `llm-pi-ai`（base bundle 已挂载）的 `providers` 中声明 `local-qwen` 路由（`api: openai-completions`、`baseURL` 为模型服务 URL、`apiKeyEnv: LOCAL_QWEN_API_KEY` 指向启动环境中的本地占位 key、`models` 声明目标模型），并把 `agent-default-model` 设为 `{ provider: local-qwen, model: qwen3.8-flash-next-iq3_s }`。
- 远端子进程 `PATH` 固定为 `C:\Windows\System32;C:\Windows`，`DSH_HOME`/`APPDATA`/`LOCALAPPDATA`/`USERPROFILE`/`TEMP` 全部隔离在 `<Root>\llm-probe` 下；`NO_PROXY` 包含模型主机 IP（局域网直连，不经过任何代理）。
- 通过打包 `dsh` 实际启动路径（主程序 `ELECTRON_RUN_AS_NODE=1` + `dsh-desktop-host` `cli.js`，与 `dsh.cmd` 完全等价）运行 `--profile headless --patch <yml> --approval-policy never -`（任务文本从 stdin 传入避免命令行转义问题；启动器参数 `--profile`/`--patch` 放在应用参数 `--approval-policy` 之前以符合启动器 commander 透传规则）。

| 指标 | 第一轮（`win7-llmprobe-2026-12-23T03-35-15Z`） | 第二轮（`win7-llmprobe-2026-12-23T03-37-52Z`） |
| --- | --- | --- |
| 总结果 | **PASS**（`summary.ok=true`，进程退出 0） | **PASS**（`summary.ok=true`，进程退出 0） |
| 静默安装 | PASS（17,020 ms，rc=0，主程序存在） | PASS（14,192 ms，rc=0，主程序存在） |
| Win7 直连 `/v1/models` | HTTP **200**（**89 ms**），返回 `qwen3.8-flash-next-iq3_s` | HTTP **200**（**103 ms**），返回 `qwen3.8-flash-next-iq3_s` |
| headless 纯模型对话 | exit **0**，**3,960 ms**，stdout 精确为 `DSH_WIN7_LLM_OK` | exit **0**，**3,634 ms**，stdout 精确为 `DSH_WIN7_LLM_OK` |
| 文件工具随机 canary 读取 | exit **0**，**3,938 ms**，stdout 精确为随机值 `CANARY_19617718607dfc57` | exit **0**，**3,729 ms**，stdout 精确为新随机值 `CANARY_0a11181ab838075f` |
| 静默卸载清理 | PASS（`UNINSTALL_APP_LEFT=False`） | PASS（`UNINSTALL_APP_LEFT=False`） |

此外在构建机侧单独用 `curl` 直连验证了模型服务的 OpenAI 协议能力：普通 `chat/completions` 返回 `content` 与独立 `reasoning_content`；携带 `tools` 的请求返回标准 OpenAI `tool_calls`（`finish_reason: "tool_calls"`），与 `llm-pi-ai` `openai-completions` 协议完全匹配。

### 本轮真机实测暴露并根治的问题（均已在 `docs/win7-compat.md` 与对应代码中记录）

1. **NSIS 7-Zip 解压报 Win32 50（`不支持该请求`）导致安装 `exit=2`**：`extract.h`/`restart-status.h` 使用 Win10 1607+ `PROC_THREAD_ATTRIBUTE_JOB_LIST`（`window-frame.dll` x86 直调 Win7 `UpdateProcThreadAttribute` 未被 YY-Thunks 改写该键）→ 回退为 `CREATE_SUSPENDED` + `AssignProcessToJobObject` + `ResumeThread`。已先在真机 x86 `SysWOW64` PowerShell 下单独验证 `InstallerExtract` 返回 0 与精确字节匹配，再在真机 `install` 步骤通过。
2. **PowerShell 2.0 `JavaScriptSerializer` 序列化 `PSObject` 嵌套哈希循环引用**：改为递归字符串拼接、仅对叶字符串调 `JavaScriptSerializer.Serialize` 转义；catch 块记录真实 `Exception.ToString()` 与 `InvocationInfo.PositionMessage`；脚本避免 BOM 后空行与缩进 here-string。
3. **主程序 Win32 193（`not a valid Win32 application`）**：Electron 主程序 PE `MajorSubsystemVersion=10` → `win7 apply` 对所有目标 PE 用 `lowerSubsystemBuffer` 降 OS/子系统版本至 ≤6.1（`writeFileReplace` 原子写入，位于哈希封存前）。
4. **Node 24 `node.exe` 退出 216（仅支持 Win10 平台检查）**：`nodeskip.mjs` 精确改写 `jne`→`jmp` 跳过 `NODE_SKIP_PLATFORM_CHECK` 门（仅对 `node.exe` 要求精确 1 处命中，不改全局 `VerifyVersionInfoW` 以免误导 Chromium 特性检测），并在环境注入中设 `NODE_SKIP_PLATFORM_CHECK=1` 双保险。
5. **CPython `getpath` 相对 `'Lib'` 与乱序 `encodings.py\Code\...` 路径**：两个 kit `PathCch*` bug 叠加——`PathCchCombineEx` 先清 `pszPathOut[0]` 破坏 CPython 原地 `out==in` 调用；`PathCchSkipRoot` 宿主 `KIM_REAL` 错指 `shlwapi.dll`（真实宿主是 `kernelbase.dll`）且对相对路径错返 `S_OK`（官方返回 `E_INVALIDARG`）。均已修复并经 Win11 真实 `kernelbase` 委托与 Win7 模拟双向矩阵锁定。
6. **LibreOffice 两个问题**：`dsoffice.exe` 要求 `SetThreadDpiAwarenessContext(-1)` 返回非 NULL（kit 改为 TLS 上下文令牌仿真，GDI 系统 DPI 语义边界如实披露）；`libreoffice-kit` 的 `await rm` 在 Win7 `ReadOnly` 的 `profile\Documents` 上 `EPERM`（JS `maxRetries` 还会递归乘方卡死）→ `prepare-dsh` 在封存哈希前把 scratch 清理改为「先上游 `rm`、失败回退原生 `fs.rmSync` + 异步 `setTimeout` 退避」，宿主 Win10/11 行为零变化。
7. **NSIS 卸载删不干净（残留 3,187 文件但报 0 文件错误）**：`uninstall-data.h`/`uninstall-report.h` 在 `FindNextFileW` 循环里边枚举边删导致 NTFS B 树变动提前 `ERROR_NO_MORE_FILES` → 改为先快照子项名并 `FindClose` 后再删除（独立 C++ 程序先在真机残留目录实测 `failures=0` 删空根目录，随后完整 `build dist` + 官方 `hostprobe` `uninstall` PASS 验证整树/注册表/协议键全清理）。
8. 其他探针与环境精确性修正：IFEO `UseFilter`/`FilterFullPath` 作用域判定、`/MT` 静态 CRT 程序 UCRT 断言改为禁止安装目录外/System32 UCRT 而非强制动态模块存在、MinGit 2.56 `ucrt64/bin` 纳入 PATH、`posix` 测试 `sort|head` 期望值修正、`web` 使用共享 `CookieContainer` 与有界流读取、`cli.mjs` `--fetch=false` 布尔解析修复、`kit build` 原子换目录保留 `kit-smoke.exe`。

## 四、平台硬边界（如实声明，非人为降版）

1. **PowerShell 7.2.24 LTS**：上游 .NET 7+（PowerShell 7.3+）已移除 Win7 支持，7.2.24 LTS 是上游支持 Win7 的最高版本；只内置一份便携版在 `resources/runtime/pwsh/`，不装 MSI、不写系统目录。
2. **Computer Use（Windows CUA）**：上游二进制自身要求 Win10 build 19041+（真机实测自行打印 `UNSUPPORTED` 并退出 `-1`）；Win7 构建通过 `cua.patch.yml` `disabled` 与 `cua-windows` `apply` 干净禁用（模型侧不会看到失效的 CUA 工具；其余工具不受影响）。
3. **交互式终端**：Win7 内核无 `condrv.sys`，ConPTY 不可用；pre-Win10 内核自动路由到 `PipeTerminalHandle`（支持交互输入输出与进程树终止；`inspectActivity` 诚实返回 `unknown`/`idle`，不提供控制台屏幕缓冲 API）。
4. **自动更新与数据隔离**：官方自动更新在 Win7 构建禁用（防止覆盖 Win7 二进制）；主程序 `DeepSeek Harness Win7.exe`、协议 `dsh-win7`、默认 `DSH_HOME` `~/.dsh-win7` 与官方版隔离，不覆盖官方配置与安装。
5. **安装路径长度建议**：虽然内置运行时在默认短路径下全部远低于 Win32 MAX_PATH 260，仍建议安装到无空格、较短的目录。
6. **版本策略严格遵守「绝不为兼容降版」**：内置 MinGit **2.56.1.2**（bash **5.3.20**、coreutils **9.0**、sed 4.10、grep 3.12、awk 5.4.2、git **2.56.1**）、Node **24.22.3**、CPython **3.12.14** + numpy **2.3.5**/pandas **3.0.1** 等现代轮子、Electron **44.11.5**（内嵌 Node **24.22.3**）全部保持上游最新/锁定现代版本，兼容性缺口全部由 `win7fixups.dll` kit、api-set 前转、PE 导入重定向/子系统版本下限与进程属性回退层吸收。

## 五、历史离线证据与一键复验命令

- 历史离线证据（在用户关机期间记录，证明关机时真机不可达且未在远端做任何写操作，作为审计历史保留）：
  - `reports/manual/win7-unreachable-evidence.txt`
  - `reports/manual/win7-connectivity-multiprobe.txt`
  - `reports/manual/win7-reachability-history.log`
  - 本轮开机后连通证据：`reports/manual/win7-reachable-evidence.txt`
- 在补丁项目根目录（Windows 10/11 构建机或任意有 OpenSSH 客户端的机器）一键复验真机：
  ```sh
  # 1) 只读连通性预检（可选）
  node tools/cli.mjs win7 hostprobe reachability
  # 2) 一键全流程：自动找最新安装包（或用 --installer D:/dsh-win7-out/<installer>.exe 指定）上传到 Win7 D:\Code\deepseek-harness-win7-test，
  #    执行全部 13 步并增量落盘报告与 GUI 截图到 reports/manual/
  node tools/cli.mjs win7 hostprobe
  ```
  注意运行环境需有 `x86_64-w64-mingw32-gcc`（`hostprobe` 的 push 阶段会先执行 `kit build` 与 `kit smoke`），并确保系统 Node 可运行维护工具（推荐隔离工具链 Node 24）。`WIN7_DEST` 默认 `D:\Code\deepseek-harness-win7-test`（强制 `D:\Code\` 下且不含空格）。测试完成后卸载步骤会把 `<WIN7_DEST>\app` 安装目录、卸载注册项和协议键清理干净。
