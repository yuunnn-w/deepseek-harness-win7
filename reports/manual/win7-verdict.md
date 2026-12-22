# Windows 7 兼容性验证结论（deepseek-harness-win7）

本文件记录最终补丁集（上游 pin `9e7a0955611d0ce6ad198b8b750cbb90ee1d120b`，上游版本 `0.3.0-rc.4`，Electron `44.11.5`）对应的验证结论。`tools/release/prepare.mjs` 会提取下方 `## 当前结论` 段落写入 `dist/release-notes.md`。

## 当前结论

最终 Windows 7 安装包已在构建主机完整构建并通过**全部非 Win7 真机验证与安装/卸载门禁**：`deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe`（502,454,105 字节 / 479.18 MiB，sha256 `a0208528214b496fd73980d672db0d692dadfbb772c66a6d7798a66d9258597f`，位于构建机 `D:\dsh-win7-out\`）。上游完整 TypeScript/打包编译 `run-gates` 11/11 通过；上游 `smoke-packaged-runtime`（打包后原生模块加载、外部插件安装与 HTTP 路由加载、离线插件管理、Office 技能加载、DOCX/XLSX/PPTX 转 PDF/渲染/重算）通过；我们的 `package check`（解包目录与静默安装后的目录树各 **82 项断言全过**）、6 入口 `win7 graph`（**0 unresolved**）、严格导入审计（**1410 个 PE、14087 条导入、0 unhandled**）、全包 kit/前转 DLL 字节一致（**26 个名称全部一致**）、`runcheck`（解包目录与安装目录各 **6/6 通过**）全部通过；NSIS **静默 per-user 安装**（`/S /D=`、无管理员/UAC、22.9 秒完成、退出码 0）与**静默卸载**（退出码 0、主程序与卸载注册表项移除）实测通过。

**真机最终安装包验证状态（如实声明）**：此前机器开机期间，已在真机 Win7 SP1 x64 上实测便携 PowerShell 7.2.24 裸 PATH 运行与包内 UCRT 加载（零 VxKex 模块）、CUA helper 硬边界 `UNSUPPORTED` 退出 `-1`、`NtQueryInformationProcess` class 58 返回 `0xC0000003` 及 PS2 编码/COM 查询兼容性；**但最终 13 步完整安装包矩阵（`win7 hostprobe`）尚未在最终真机上执行**——用户已关机 Win7 电脑。2026-12-22T21:46Z–21:47Z（本地 2026-12-23 05:46–05:47）经 4 种独立方法确认 `192.168.0.107:22` TCP 超时不可达（`ETIMEDOUT`、ssh 退出码 255 `Connection timed out`、原生 `TcpClient` 8 秒无 SYN-ACK、`Test-NetConnection TcpTestSucceeded=False`，另 `ping` 收到本机 `192.168.0.105` 的 ARP 目标不可达回复），探测全程**未在远端创建、修改或删除任何文件**（证据见 `reports/manual/win7-unreachable-evidence.txt`、`win7-connectivity-multiprobe.txt`、`win7-reachability-history.log`）。机器开机后运行一键命令即可执行完整真机矩阵并自动产出增量报告与 GUI 截图：`node tools/cli.mjs win7 hostprobe --installer D:/dsh-win7-out/deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe`（或直接 `node tools/cli.mjs win7 hostprobe` 自动定位最新安装包）。

## 一、最终交付产物与指纹

- 安装包路径（构建机）：`D:\dsh-win7-out\deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe`
- 大小：`502,454,105` 字节（`479.18` MiB）；`.blockmap` 同步生成。
- SHA-256：`a0208528214b496fd73980d672db0d692dadfbb772c66a6d7798a66d9258597f`
- 免安装解包目录（构建机）：`D:\dsh-win7-out\win-unpacked\`（共 `10,477` 个文件、`1,650,234,202` 字节；指纹清单 `reports/package-manifest.json` 由 `node tools/cli.mjs package manifest write` 生成）。
- 上游与 pin：`upstream.json` `tracking.pin: "master"`、`tracking.commit: "9e7a0955611d0ce6ad198b8b750cbb90ee1d120b"`（上游包版本 `0.3.0-rc.4`）。
- 补丁序列：`patches/series` 10 条（`10-win7/0001`–`0007`、`20-build/0001`–`0003`）+ 1 个 overlay 基础提交（7 个 overlay `.ts` 文件，均在 `overlay/ALLOWED_PATHS.json` 声明）。
- 兼容层：kit 共 `26` 个 DLL（`win7fixups.dll` 自研 C 实现 + 25 个完整 `api-ms-*` 前转 DLL）；`win7fixups.dll` 共 `1282` 个导出（含 `win7fixups-forward.def` 对 Win7 原生函数的 1165 个 host forwarder + 1 个序数导出与 C 实现）。
- 随包许可文本：根目录 `LICENSE.electron.txt`、`LICENSES.chromium.html`、`UPSTREAM-THIRD_PARTY_NOTICES.txt`（30,469 字节，上游 npm 汇总声明）、`DSH-WIN7-THIRD_PARTY_NOTICES.txt`（46,277 字节，本补丁项目完整第三方声明，含 **YY-Thunks MIT 全文（`Copyright (c) 2018 Chuyu-Team`）、GCC Runtime Library Exception v3.1 全文、MinGW-w64 runtime notices 全文**，根目录与 `resources/win7-kit/` 各一份且由 `package check` 强制断言）；PowerShell `LICENSE.txt`/`ThirdPartyNotices.txt`、CPython `LICENSE.txt`、MinGit `LICENSE.txt`/`COPYING.GPL-3.0.txt`/`usr/share/licenses/`、LibreOffice `licenses/`/`sources/`。

## 二、构建主机已实测通过的验证（均可复现）

1. **补丁与序列可重现性**：
   - `node tools/cli.mjs patch reroll` 后 `patch lint`：`10 series entries, 0 errors, 0 warnings`。
   - `node tools/cli.mjs patch verify --fetch=false --report-only`：单独打到 pin 上 **10 exact, 0 need 3way, 0 conflict**。
   - `node tools/cli.mjs check`：**4/4 steps passed**（含顺序 `git am --3way` 10/10、overlay 规则、API 表与风险面基线、`win7 symbols` 115 行对照 6.1/6.2/10.0 导出表零矛盾）；`overlay check`：`7 files, 0 errors`。
2. **维护工具与合成 PE 单测**：`node --test "tests/**/*.test.mjs"`：**23/23 通过**（含 PE32/PE32+ 导出目录偏移、畸形 `nFunctions` 防死循环、`win7 graph` 同名防碰撞精确入口解析、`runcheck` 非零退出码与 loader 状态码判失败、`isVenvTemplatePath` 与 delay-only/静态导入区分、`runcheck`/overlay no-op 契约、PS 探针 `$PID`/`$args`/PS3 cmdlet/ASCII/`$ALL`==`ALL_STEPS` 契约）。
3. **兼容层构建与双模式语义冒烟**：`kit build` 自验 26 个 DLL 通过（kit 无 CRT 导入、导入全部 Win7 6.1 可满足）；`kit smoke` 在默认委托模式与 `DSH_WIN7_KIT_EMULATE_ONLY=1` 模拟模式下 **均 `exit=0`**（覆盖 `WaitOnAddress`、时钟、`ProcessPrng`、栈限制、HSTRING/RoInitialize、`GetHostNameW`、缓解策略、`DuplicateHandle` 守卫、`UpdateProcThreadAttribute`、class 58 句柄枚举、`PathCch*`、`CopyFile2` 及取消、`Pss*`、`AddDllDirectory`+`LoadLibraryExW` LIFO 加载、XState 5 函数、`RoOriginateLanguageException` 哨兵不改写）。
4. **上游完整编译门禁**：`pnpm run build --profile local`（隔离 Node 24.22.3 + pnpm 11.28.5）**`run-gates: 11 passed, 0 failed, 0 skipped`**。
5. **上游打包期运行时冒烟（`package-target` 内部自动执行并通过）**：
   - `runtime:smoke`（staging 目录）与 `smoke-packaged-runtime`（打包后的 `win-unpacked`）均通过：运行时描述符 sha256 校验、Electron-as-Node 原生模块加载（`koffi`/`sharp`/`html`/`pty`/`pnpm`/`grep`/`glob` 全 true）、CLI 离线插件安装/移除、外部冒烟插件安装及 `/desktop-smoke` HTTP 路由与 `/desktop-smoke-install` 在线安装返回精确文本、Office 技能加载、**DOCX/XLSX/PPTX → PDF、图像渲染、转换与重算全部通过**。
6. **包内容与二进制门禁**：
   - `package check`：解包目录 `D:/dsh-win7-out/win-unpacked` 与静默安装后的目录 `.cache/ic` **各 82 项断言全部通过**（ASAR 完整性与精确入口 `package.json`/`lib/main.js` 字符串、Chromium 4 处 `ProcessPrng` 路由 + 1 处 `GetHostNameW` 查找重定向 + 1 处 UA 分支在 `@electron/fuses` 后仍生效、`GetProcessMitigationPolicy`/`DuplicateHandle`/`LoadLibraryExW` 由 kit C 实现导出且不再从 `kernel32` 导入）。
   - `win7 graph`（多入口精确路径闭包）：主 exe（3 镜像）、`node.exe`（2 镜像）、`python.exe`（24 镜像）、`bash.exe`（3 镜像）、`git.exe`（17 镜像）、`dsoffice.exe`（30 镜像）**6 链全部 0 unresolved**（解包目录与安装目录均通过）。
   - 严格导入审计 `collectImports`：**1410 个 PE、14087 条导入、0 unhandled**；`win7 imports --dir D:/dsh-win7-out/win-unpacked` 门禁退出码 0。
   - kit 一致性：26 个 kit/前转名称全包逐字节 sha256 一致（`true`）；`runtime/pwsh/` 保持官方便携原字节（其中 140 个 PowerShell 官方自带微软 `api-ms-*` DLL 未被改动）。
   - x86 NSIS 安装器辅助 `window-frame.dll`：PE32 x86、GUI 子系统、版本 **6.1**、10 个导入 DLL 全是 Win7 原生库、对 Win7 6.1 导出表 **0 缺失函数**、无 CRT/UCRT 导入（VS2022 编译 + `YY_Thunks_for_Win7.obj` 静态链接 + `/SUBSYSTEM:WINDOWS,6.01`）。
7. **非 GUI 运行探针（`runcheck`，中性 cwd、非程序目录启动）**：解包目录与已安装目录均 **6/6 通过**：
   - 主程序 `ELECTRON_RUN_AS_NODE=1`：`DSH_MAIN_NODE_OK 24.22.3 true true`（Node 24.22.3、hostname 非空、`node:sqlite` 可用）；
   - 内置 `node.exe`：`DSH_NODE_OK 24.22.3 sqlite`；
   - 内置 `python.exe`：`DSH_PY_OK 2.3.5 3.0.1`（含 `numpy` 2.3.5、`pandas` 3.0.1 原生扩展）；
   - 内置 `bash.exe`：`DSH_BASH_OK 5.3.20(1)-release`；
   - 内置 `git.exe`：`git version 2.56.1.windows.2`；
   - 便携 `pwsh.exe`：`PWSH_OK 7.2.24`（约 0.55–0.67 秒启动）。
8. **静默安装与卸载实测（`package install-check`）**：安装包以 `/S /D=<repo>/.cache/ic` per-user 静默安装（无 UAC，退出码 0，耗时约 **22.9 秒**），对已安装目录树跑 `package check`（82 项全过）与 `runcheck`（6/6 全过），随后运行 `Uninstall DeepSeek Harness Win7.exe /S` 静默卸载（退出码 0，30 秒内主程序被移除，清理通过包内 `pwsh` 执行 `uninstall-registration.ps1`/`command-path.ps1` 完成，NSIS 栈平衡）。
9. **上游受影响包聚焦 `vitest`（隔离 Node 24.22.3，`DSH_WIN7_COMPAT` 未设）**：
   - 合并套件 **12 个测试文件全过、248 passed / 2 skipped（共 250）**：`environment.spec.ts`、`environment-query.spec.ts`、`default-directory.host.spec.ts`、`pwsh-local` `program`/`settings`/`executor`、`subprocess-local` `control`、`update-coordinator`、`desktop-build-paths`、`desktop-package-environment`、`file-applications-windows`、`command-path`。
   - `file-applications-windows.spec.ts` 额外在 `DSH_WIN7_PWSH_EXE` 指向内置便携 `pwsh.exe` 7.2.24 模式下单独再跑 **通过**（PowerShell 5.1 回退与 pwsh 7.2.24 双模式均通过真实 COM Shell 关联注册、查询与调用）。
   - Windows 上被上游 `vitest.config.ts` 排除的 `bash-local` 内置 bash 路径与 `childEnv` 注入用隔离 Node + `tsx` 直接对源码模块断言通过（`BASH_AND_ENV_SRC_CHECK_OK`）。
   - 探针预演：`node_probe.cjs`（bundled node 与 Electron-as-Node）、`py_probe.py`（干净 PATH 仅 `System32;C:\Windows`）、`terminal_probe.mjs`（Electron-as-Node 直接加载包内模块，管道 `PipeTerminalSession` 收到 `PIPE_MARK_42`、terminate 后 `done` 结算且 `running=false`）均 exit 0 / `ok:true`；`command-path.ps1` 在隔离临时注册表键上的 `inspect`/`install`/`remove` 指纹往返闭环实测通过。

## 三、此前在真机 Windows 7 SP1 x64 上已实测的事实（机器开机期间实测，非模拟）

- 便携官方 PowerShell **7.2.24** 在干净 `PATH`（`C:\Windows\System32;C:\Windows`）下运行，`PSVersion=7.2.24`，`ucrtbase.dll` 从包目录加载（非 `System32`），`kexdll`/`verifier`/`kex` 模块数为 **0**（无 VxKex 参与），退出码 0。
- 上游 `dsh-cua-windows` 原生二进制在真机 Win7 上自行打印 `UNSUPPORTED: Windows CUA requires Windows 10 build 19041 or later` 并以 `-1` 退出 → 证实 CUA 是上游自身硬系统底线，按 ADR 0005 在 Win7 构建干净禁用。
- 真机 6.1.7601 上 `NtQueryInformationProcess` class 58 实测返回 `STATUS_INVALID_INFO_CLASS`（`0xC0000003`），`NtQuerySystemInformation(16)` 句柄表偏移经 `GetProcessHandleCount` 核对一致（kit class 58 模拟的事实依据）。
- PowerShell 2.0 的 `GetEncoding(65001)` 与 `SWbemLocator` + `Properties_(...).Value` 查询在系统 PowerShell 与便携 pwsh 7.2.24 上均实测可用。
- 目标机无 `tar.exe`（Win10+ 才内置 bsdtar），装有 OpenSSH（开机时 `azusa` BatchMode SSH 可用），`D:\Code\` 可写。`hostprobe` 上传使用 SFTP `scp` 和 UTF-8 BOM `.ps1`，不依赖 `tar`。

## 四、平台硬边界（如实声明，非人为降版）

1. **PowerShell 7.2.24 LTS**：上游 .NET 7+（PowerShell 7.3+）已移除 Win7 支持，7.2.24 LTS 是上游支持 Win7 的最高版本；只内置一份便携版在 `resources/runtime/pwsh/`，不装 MSI、不写系统目录。
2. **Computer Use（Windows CUA）**：上游二进制自身要求 Win10 build 19041+；Win7 构建通过 `cua.patch.yml` `disabled` 与 `cua-windows` `apply` 干净禁用（模型侧不会看到失效的 CUA 工具；其余工具不受影响）。
3. **交互式终端**：Win7 内核无 `condrv.sys`，ConPTY 不可用；pre-Win10 内核自动路由到 `PipeTerminalHandle`（支持交互输入输出与进程树终止；`inspectActivity` 诚实返回 `unknown`/`idle`，不提供控制台屏幕缓冲 API）。
4. **自动更新与数据隔离**：官方自动更新在 Win7 构建禁用（防止覆盖 Win7 二进制）；主程序 `DeepSeek Harness Win7.exe`、协议 `dsh-win7`、默认 `DSH_HOME` `~/.dsh-win7` 与官方版隔离，不覆盖官方配置与安装。
5. **安装路径长度建议**：虽然内置运行时在默认短路径下全部远低于 Win32 MAX_PATH 260（真机默认安装路径 `C:\Users\<user>\AppData\Local\Programs\...` 下最长文件约 180 字符），仍建议安装到无空格、较短的目录。

## 五、Win7 离线证据与开机后一键复验步骤

- 多方式离线证据文件（均已在本地 `reports/manual/` 保存）：
  - `reports/manual/win7-unreachable-evidence.txt`（`hostprobe reachability` 生成）
  - `reports/manual/win7-connectivity-multiprobe.txt`（4 种独立 TCP/SSH 方法 + `Test-NetConnection` + ICMP/ARP 观察汇总）
  - `reports/manual/win7-reachability-history.log`（追加式历史记录）
- 机器开机并联网后，在补丁项目根目录（Windows 10/11 构建机或任意有 OpenSSH 客户端的机器）执行：
  ```sh
  # 1) 只读连通性预检（可选）
  node tools/cli.mjs win7 hostprobe reachability
  # 2) 一键全流程：自动找最新安装包并上传到 Win7 D:\Code\deepseek-harness-win7-test，执行 13 步并增量落盘报告与 GUI 截图
  node tools/cli.mjs win7 hostprobe
  ```
  或通过 `WIN7_DEST=D:\Code\deepseek-harness-win7-test`（默认即此值，强制 `D:\Code\` 下且不含空格）调整路径。测试完成后卸载步骤会清理 `<WIN7_DEST>\app` 安装与测试注册项。
