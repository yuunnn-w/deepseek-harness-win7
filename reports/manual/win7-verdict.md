# Windows 7 兼容性验证结论（deepseek-harness-win7）

本文件记录补丁集的验证结论。`tools/release/prepare.mjs` 会提取下方 `## 当前结论` 段落写入 `dist/release-notes.md`。项目许可证与 `kimi-code-win7` 相同：**MITNC-1.0（`LicenseRef-MITNC-1.0`）**。

## 当前结论（上游 pin `c66d0951286d8351e85186dc50d660ae2703ba4c`，上游版本 `0.4.1-alpha.1`，补丁版本 `0.1.4`）

上游发布 `dsh-v0.4.1-alpha.1`（`c66d095128`，相对上一 pin `a27af8b272` 有 356 个提交：`cordis 4.3.1-alpha.1` 等 vendor 升级、`bash-local`/`pwsh-local` 重构到 `LocalShellExecutor`、新增 Electron focus patch、cua 配置精简等）。补丁集仍为 **15 条**（`10-win7` 11 条 + `20-build` 4 条）、overlay **9 个文件**，其中 3 条补丁按上游重构重新适配（系列顺序不变）：`10-win7/0002` 重新落到重构后的 `packages/shell/bash-local/src/index.ts`（`LocalShellExecutor<Config>` 上的 bundled `bash.exe` program getter）；`10-win7/0004` 重新落到精简后的 `cua.patch.yml`（上游移除 `config.agentPreset: ptc`）；`20-build/0002` 重新落到 `prepare-runtime.ts`（非 Win7 分支保留上游的 `patchElectronDistribution` focus patch 调用）。上游 focus patch 绑定原版 Electron 44.11.5 `electron.exe` 摘要，Win7 流程改为在 `tools/runtime/prepare-electron.mjs` 中对解压出的原版 `electron.exe` **先应用上游 focus patch、再跑 Win7 PE 通道**（`.win7-electron.json` 记录 `focusPatch.applied=true`，打包后的 `DeepSeek Harness Win7.exe` 在 RVA `0xB798150` 含完整 focus stub 字节，Chromium 站点仍为 `ProcessPrng=4 / GetHostNameW=1 / UserAgentHint=1`）。本地构建产物目录改为工作区内 `<repo>/../out/build`（`tools/build/run.mjs` 设置 `DSH_WIN7_ARTIFACTS_DIR` 默认值，`tools/lib/artifact.mjs` 同步；CI 仍显式使用 `D:/dsh-win7-out`）。

静态门禁：`patch lint` **15 条 0 错误 0 警告**、`patch verify --fetch=false` **15 exact**、`overlay check` **9 文件 0 错误**、`check` **4/4**（Win7 风险面审计基线更新 4 个良性新增命中：`packages/experimental/auto-review/src/{facts,context,request}.ts` 的 `block.nodes`/`input.nodes` 属性误报与 vitest mock `packages/bundle/web-app/tests/dual-host-office.spec.ts`）、维护单测 **55/55**。

本地 0.1.4 候选安装包 `out/build/deepseek-harness-win7-0.4.1-alpha.1-win-x64-unsigned.exe`（**502,255,300 字节**，SHA-256 **`132348702a42fef0f3ebe3ccc9ae93f57607d57889fc5e5194b18fbcfded8672`**）实测结论：

1. **构建机全量门禁全过**：`build dist` **exit 0**；`package check` **89 项断言**（解包树与静默安装树各一遍）；6 入口 `win7 graph` **0 unresolved**；严格导入审计 **1362 PE / 13867 导入 / 0 unhandled**；kit 一致性 26 DLL 逐字节一致；`runcheck` **6/6**；静默 per-user 安装/运行/卸载 `install-check` 通过。
2. **真机 Windows 7 SP1 x64 `hostprobe`：14/14 PASS**（报告 `reports/manual/win7-hostprobe-2026-12-29T16-33-31Z.{md,json}`，`summary: {"ok":true,"passed":14,"total":14}`，安装包 sha256 `13234870…`）：install、kit-smoke、node、python、pwsh、posix、office、terminal、sandbox0、cli、web、gui（`mainAlive=True maxRenderers=2 visibleWindows=1 kitOk=True ucrtOk=True`）、uninstall 全部通过。
3. **真机 Windows 7 SP1 x64 `upgradeprobe`（旧包 = 0.1.3 Release 安装包 `7c5469fc…`，新包 `13234870…`，模型 `http://192.168.0.112:8080/v1` `deepseek-v4.1-flash-1214`）**：前 **13/15 步全部 PASS**（`preconditions`、`default-install`、`env-isolation`、`ambient-registry-env`、`model-home`、`path-owner`、`gui-isolation`、`repeat-upgrade` `obsoletePayloadGone=True userInsideKept=True junctionTargetKept=True manifest=True stale=0`、`relocate-upgrade`、`uninstall-relocated`、`old-custom-install` `oldGeneration=modern`、`old-to-new-custom-upgrade` `asarChanged=True newShims=True keepOk=True legacyMigrated=True legacyRestored=True pathKept=True`、`uninstall-upgraded-custom`、`old-default-to-new-default-upgrade` `oldGeneration=modern oldInstalledAtExpectedDefault=True newInPlaceAtRegisteredPath=True noDuplicateOtherDefault=True unKeys=1`）；执行 `final-uninstall-audit` 时测试机 SSH 服务开始无 banner 断开（TCP 22 可连接但立即关闭，主机侧故障），该步与 `cleanup-sentinels` 待主机恢复后补跑。
4. 0.1.3 及更早的真机结论保留在下文历史段落。

## 历史结论（上游 pin `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`，上游版本 `0.4.0-rc.1`，补丁版本 `0.1.3`）

本轮修复升级/重装时安装目录内用户文件被清除的问题（上游目录事务替换会把旧安装目录整体改名为 `.old-*` 后 `RMDir /r` 删除，连安装目录内的非载荷用户文件/便携 home/工作区/链接都会丢失，且 `RMDir /r` 会跟随 junction 删除目标）。遵循“只打补丁不改变上游重装逻辑”：上游 `dshStageApplication` / `dshPromoteDirectories` / `dshRollbackDirectories` / `dshFinishDirectories` 的阶段划分、`.new-*`/`.old-*` 命名、`MoveFileExW` 重试与回滚流程全部保持不变，仅新增 `20-build/0004-preserve-user-files-on-upgrade.patch` + overlay `apps/desktop/installer/install-manifest.h`（第 9 个 overlay 文件，编入 `window-frame.dll`）：安装时写入 `<install>\.dsh-win7-install-manifest` 记录载荷条目；升级完成前 `InstallerFinalizeDirectories` 把旧目录中不属于旧载荷的用户文件/子目录/junction 迁入新目录（旧版无 manifest 时按“新载荷中不存在即用户文件”回退；同名冲突保留新载荷；junction 只移动链接本身不进入目标），再用快照式、不跟随重解析点的 `uninstall_data::RemoveTree` 删除旧目录；迁移/清理失败则保留 `.old-*` 并延迟清理；回滚路径的 `RMDir /r` 同样换成不跟随重解析点的 `InstallerRemoveTree`。常规重装/升级对 Harness home（`~/.dsh-win7`）与 Electron `userData`（`%APPDATA%\DeepSeek Harness Win7`）的保留行为与官方逻辑一致，实测摘要完全不变；仅手动完整卸载按官方逻辑删除 `userData`、保留 Harness home。

补丁集现为 **15 条**（`10-win7` 11 条 + `20-build` 4 条）、overlay **9 个文件**；`patch lint` **15 条 0 错误 0 警告**、`patch verify --fetch=false` **15 exact**、`overlay check` **9 文件 0 错误**、`check` **4/4**、维护单测 **55/55**。

本地 0.1.3 候选安装包 `deepseek-harness-win7-0.4.0-rc.1-win-x64-unsigned.exe`（**502,120,722 字节**，SHA-256 **`c53a4003ac3798e852afb22dd62fa849d6e3321f017ad071727a2c84480275a5`**）实测结论：

1. **构建机全量门禁全过**：`build dist` **exit 0**；`package check` **89 项断言**（解包树与静默安装树各一遍）；6 入口 `win7 graph` **0 unresolved**；严格导入审计 **1362 PE / 13867 导入 / 0 unhandled**；kit 一致性 26 DLL 逐字节一致；`runcheck` **6/6**；静默 per-user 安装/运行/卸载 `install-check` 通过（并断言 `.dsh-win7-install-manifest` 含主程序与 `resources\app.asar`）。主机上用编译后的 `window-frame.dll` 直接验证：用户根文件/嵌套文件/目录保留、旧载荷与旧目录删除、junction 不跟随（外部目标保留）、旧版无 manifest 回退、同名新载荷优先、`InstallerRemoveTree` 只删链接。
2. **真机 Windows 7 SP1 x64 真实 0.1.2 → 0.1.3 原地升级**（已装 0.1.2，含 21 个文件的 `~/.dsh-win7`、86 个文件的 `%APPDATA%\DeepSeek Harness Win7`，并在安装目录内放置用户文件/嵌套目录/junction）：`/S` 安装器 **exit 0**（14.8 s），`userFileKept=True userNestedKept=True junctionIsReparse=True junctionTargetKept=True manifestPresent=True manifestEntries=11507 homeDigestSame=True userDataDigestSame=True locSame=True unSame=True protoSame=True pathSame=True`，无 `.old-*` 残留。
3. **真机 Win7 `upgradeprobe` 15/15 PASS**（`reports/manual/win7-upgradeprobe-2026-12-29T12-26-27Z.{md,json}`，`cleanupOk=true`、`stagingRemoved=true`，旧包为真实 0.1.2 `fc13faa3…`，模型 `http://192.168.0.112:8080/v1` `deepseek-v4.1-flash-1214`）：`repeat-upgrade` 断言 `obsoletePayloadGone=True userInsideKept=True junctionTargetKept=True manifest=True markerKept=True ownerKept=True pathKept=True stale=0`；真实 0.1.2（无 manifest）自定义路径原地升级 `asarChanged=True newShims=True keepOk=True legacyMigrated=True legacyRestored=True pathKept=True`；`old-default-to-new-default-upgrade` 原地升级到 `-win7` 默认目录且无重复目录；`final-uninstall-audit` `officialMismatches=0 shortcutsExactBaseline=True pathRestoredByUninstaller=True userDataClean=True payloadLeft=0`。
4. **真机 Win7 `hostprobe` 14/14 PASS**（`reports/manual/win7-hostprobe-2026-12-29T12-36-26Z.{md,json}`），GUI 截图人工目视确认正常渲染。
5. 0.1.2 及更早的真机结论保留在下文历史段落。

## 历史结论（上游 pin `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`，上游版本 `0.4.0-rc.1`，补丁版本 `0.1.2`）

当前上游 pin 不变：`a27af8b2726eccfcbdbffc1c79b5100248bb81bc`（上游 `0.4.0-rc.1`，Electron 44.11.5 / Node 24.22.3）。补丁集现为 **14 条**，在 0.1.1 的 13 条基础上新增 `10-win7/0011-sandbox-session0-desktop.patch`（Win7 Session 0 沙箱私有窗口站/桌面 + `STARTUPINFO.lpDesktop`），并更新 overlay：`pipe-terminal.ts` 增加活动/前台进程检测，新增 `session0-desktop.ts`；`stage-posix` 补齐同版本 GNU coreutils 9.0 `base64.exe`/`sha256sum.exe`（来自 sha256 固定的 PortableGit 2.56.1.2）。`patch lint` **14 条 0 错误 0 警告**、`patch verify --fetch=false` **14 exact**、`overlay check` **8 文件 0 错误**、维护单测 **55/55**、`tsc -b` 与 `oxlint` 对改动包/文件干净。

本地 0.1.2 候选安装包 `deepseek-harness-win7-0.4.0-rc.1-win-x64-unsigned.exe`（`D:\Code\TypeScript\deepseek-harness-win7\out\`，**502,107,675 字节**，SHA-256 **`fc13faa3f73d0776a2a18c08b6bca3bfa2e287400c476e82b2325d2ffffb9952`**）实测结论：

1. **构建机全量门禁全过**：`build dist` **exit 0**；`package check` **89 项断言**在解包树与静默安装树各全过；6 入口 `win7 graph` **0 unresolved**；严格导入审计 **1362 PE / 13867 导入 / 0 unhandled**；kit 一致性 26 DLL 逐字节一致；`runcheck` **6/6**；静默 per-user 安装/运行/卸载 `install-check` 通过。
2. **管道终端活动/前台检测**：主机真实 `pwsh 7.2.24` 提示符标记测试与打包后 `terminal_probe.mjs`（`ELECTRON_RUN_AS_NODE=1 DSH_WIN7_FORCE_PIPE_TERMINAL=1`）通过：`TERM_PROBE_OK`，`busyDuringChild=true`、`foregroundIsChild=true`、`activityAfterChild="unknown"`、`busyClearedAfterChild=true`、`runningAfterTerminate=false`。
3. **Win7 Session 0 沙箱修复**：`sandbox_probe.mjs` 在打包 `win-unpacked` 上（带/不带 `DSH_WIN7_FORCE_SESSION0_DESKTOP=1`）通过：`pipeExit=7`、`insideExists=true`、`outsideExists=false`、`inheritExit=7`、`readOnlyWrote=false`；强制私有桌面路径下子进程报告 `WINSTA=dsh-win7-<pid>-<id>`、`DESKTOP=Default`，构建主机 Session 0 SYSTEM 计划任务亦通过。Session 1 与 Win10+ 保持原行为。
4. **MinGit 额外工具**：`runtime posix` 主机探针通过：`base64 (GNU coreutils) 9.0`、`sha256sum (GNU coreutils) 9.0`，编码/哈希结果精确匹配，`win7 graph` 对 `base64.exe`/`sha256sum.exe` 等 5 条链 0 unresolved。
5. **真机 Windows 7 SP1 x64（`azusa@192.168.0.107:22`）`hostprobe`：14/14 PASS**（报告 `reports/manual/win7-hostprobe-2026-12-28T09-34-20Z.{md,json}`，`summary: {"ok":true,"passed":14,"total":14}`，安装包 sha256 `fc13faa3f73d0776a2a18c08b6bca3bfa2e287400c476e82b2325d2ffffb9952`）：新增 `sandbox0` 在真实 Session 0 SSH 下通过（`pipeExit=7`、`insideExit=0`、`insideExists=true`、`outsideExit=1`、`outsideExists=false`、`inheritExit=7`、`readOnlyExit=1`、`readOnlyWrote=false`）；增强 `posix` 通过（`base64 (GNU coreutils) 9.0`、`sha256sum (GNU coreutils) 9.0`，编码 `d2luNy1wb3NpeA==`、哈希 `43463375e710cb392172b2be2743d2e74bd3adf0b02d80bc70e9d30be3207a70`）；增强 `terminal` 通过（`ctor="PipeTerminalSession"`、`busyDuringChild=true`、`foregroundIsChild=true`、`activityAfterChild="unknown"`、`busyClearedAfterChild=true`）；其余 11 步同前全过。
6. **0.1.1 及更早的真机结论保留在下文历史段落**：0.4.0-rc.1 的 13 步 `hostprobe` 13/13、`llmprobe`、20/20 Session-1 能力探针、headless pwsh 工具 2× PASS，以及 0.3.0-rc.4 的四套矩阵均为真实 Win7 证据；0.1.2 未改动这些已通过路径的兼容逻辑（Session 1/桌面启动行为不变）。

## 历史结论（上游 pin `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`，上游版本 `0.4.0-rc.1`，补丁版本 `0.1.1`）

当前上游 pin：`upstream.json` `tracking.pin: "master"`、`tracking.commit: "a27af8b2726eccfcbdbffc1c79b5100248bb81bc"`（上游 `package.json` 版本 **`0.4.0-rc.1`**，对应上游 tag `dsh-v0.4.0-rc.1`）；Electron **`44.11.5`** / 内嵌 Node **`24.22.3`**；`scripts/primary-runtime/lock.json` 的 win-x64 内容未变。补丁集现为 **13 条**：在上一轮 11 条基础上新增 `10-win7/0009-file-associations-raw-com.patch`（Win7 .NET 6 RCW 无法包装 `SHAssocEnumHandlers` 返回对象 → 改用原始 COM vtable）与 `10-win7/0010-sandbox-job-fallback-in-win7-outer-jobs.patch`（ACL 沙箱 runner 在 Win7 外层 Job 下回退跳过内层 Job 分配），并修正 `10-win7/0005`（PS2 WMI 用 `.Properties_.Item(...)`、`-EncodedCommand` 关闭 stdin、Documents 目录回退）。`patch lint` **13 条 0 错误 0 警告**、`patch verify --fetch=false` **13 exact**、`overlay check` 7/0、`check` 4/4、维护单测 **55/55**、上游聚焦 `vitest` **9 文件 129 passed / 1 skipped**。

本地最终候选安装包 `deepseek-harness-win7-0.4.0-rc.1-win-x64-unsigned.exe`（`D:\dsh-win7-out\`，**502,059,730 字节**，SHA-256 **`e650543380e243953bf6129efba20af6d0908a2f7767a5dee70e2bbc132403bb`**）实测结论：

1. **构建机全量门禁全过**：`build dist` **exit 0**（上游 `run-gates` 12 门全过、Office 文档往返转换通过；`package check` **87 项断言**在解包树与静默安装目录各全过一遍；6 入口 `win7 graph` **0 unresolved**；严格导入审计 **1360 PE / 13861 导入 / 0 unhandled**；kit 一致性 26 个 DLL 逐字节一致；`runcheck` **6/6**；宿主静默 per-user 安装/运行/卸载 `install-check` 通过）。
2. **真机 Windows 7 SP1 x64（`azusa@192.168.0.107:22`）`hostprobe`：13/13 PASS**（报告 `reports/manual/win7-hostprobe-2026-12-27T16-01-38Z`，覆盖 install/kit-smoke/node/python/pwsh/posix/office/terminal/cli/web/gui/uninstall）。
3. **真机 `llmprobe`：PASS**（`http://192.168.0.110:8080/v1`，模型 `qwen3.8-flash-next-iq3_xxs`；报告 `win7-llmprobe-2026-12-27T16-04-58Z`，`modelsOk/chatOk/toolOk/homeIsoOk` 全 true，静默卸载零残留）。
4. **Session 1 综合能力探针：20/20 PASS（连续两轮）**（`reports/manual/win7-capability-probe-2026-12-27.{md,json}`）：Python 14 个预置包导入、`pip 26.2.1`、`venv` 创建、`pnpm 11.28.5` 离线安装本地依赖、`sharp` 图像缩放、`node-pty` 加载、`koffi` FFI、`directory-picker-native` 导入、`nativeFileApplications` 文件关联（11 个处理器）、`host-environment` 遥测（`6.1.7601.27366`/x64/12 核）、`dsh-win7://` 协议注册、CLI shim `--version`、PS2 版本/CPU/文档目录查询、ACL 沙箱 pwsh workspace-write 写入/越界拒绝/read-only 拒绝。
5. **Agent headless pwsh 工具端到端：连续两轮 PASS**（`win7-pwshprobe-2026-12-27.{md,json}`）：模型实际调用 `pwsh` 工具执行 `Get-Content canary.txt -Raw`（会话日志 `tool/call name=pwsh`、job completed），回复随机 canary 与文件一致；`command-manager` PATH install/remove 与 PS2 open-in-app 图标提取（2,653 字节 PNG）亦通过。
6. **CUA（电脑操作）评估：保持禁用**（`reports/manual/win7-cua-assessment.md`）：上游 `dsh-cua-windows` 为框架依赖 `net48`（裸 Win7 无 .NET 4.8）、硬编码 Win10 19041 检查，并依赖 WinRT `Windows.Graphics.Capture`（`combase.dll`）、`GetDpiForWindow`/`SetThreadDpiAwarenessContext`、`shcore.dll`、`GetApplicationUserModelId`、`shell:AppsFolder`、D3D12/DirectComposition；真机 `dsh-cua-windows.exe` 输出 `UNSUPPORTED`（exit -1），`dsh-app-cast-helper.exe` exit 3。启用需要 fork 级重写，不属于最小补丁范围。
7. **已知 Win7 平台限制**（`reports/manual/win7-sandbox-session0-evidence.md`）：交互式 Session 1 沙箱正常；Session 0（SSH/WMI）下受限令牌沙箱子进程（cmd/pwsh/where/hostname 等）均 `0xC0000142`；MSYS/Git Bash 在写限制受限令牌下报 `couldn't create signal pipe, Win32 error 5`（上游 Windows 默认禁用 bash 工具、使用 pwsh 工具；沙箱外 bash/git 正常）。已评估 MinGit `2.98.0-rc1`（PR #148 只修 AppContainer）与 `msys-sandbox-compat` shim（Win7 退出 1），均未采用。

## 历史结论（pin `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`，上游 `0.4.0-rc.1` 首次构建，补丁 0.1.0）

当前上游 pin：`upstream.json` `tracking.pin: "master"`、`tracking.commit: "a27af8b2726eccfcbdbffc1c79b5100248bb81bc"`（上游 `package.json` 版本 **`0.4.0-rc.1`**，对应上游 tag `dsh-v0.4.0-rc.1`），Electron **`44.11.5`** / 内嵌 Node **`24.22.3`** 与上一 pin 相同；`scripts/primary-runtime/lock.json` 的 `win-x64` 内容逐字节未变（仅新增 `win-arm64` 条目）。本轮回滚 11 条补丁：上游重构了桌面打包脚本（`desktop-build-paths.mjs`、`electron-builder-config.mjs`、`installer.nsh`、`package-target.ts`、`prepare-*` 等），`20-build/0001` 与 `20-build/0002` 按新上游结构逐项移植（代码行数 97+/16- 与 72+/10- 与旧补丁完全一致），其余 9 条干净应用/重滚；`patch lint` **11 条 0 错误 0 警告**、`patch verify --fetch=false` **11 exact**、`overlay check` **7 文件 0 错误**、`check` **4/4**（Win7 面审计新增 13 个文件逐项研判为良性：12 个为 JS 属性 `.node` 误报，1 个为构建期 CUA 辅助选择 `cua/src/native-build.ts`，CUA 已在 Win7 由 `10-win7/0004` 禁用；已更新审计基线）、维护单测 **55/55 通过**、kit **26 DLL** 构建与双模式 smoke 全 PASS。

本地候选安装包 `deepseek-harness-win7-0.4.0-rc.1-win-x64-unsigned.exe`（`D:\dsh-win7-out\`，**502,055,949 字节**，SHA-256 **`9d4a6957daa8892f3e3fef2091b8be9646e0196fb3241702642512c694507954`**）实测结论：

1. **构建机全量门禁全过**：`build dist` **exit 0**（上游 `run-gates` **12 门全过**、Office 文档往返转换通过；`package check` **87 项断言**在解包树与静默安装目录各全过一遍；6 入口 `win7 graph` **0 unresolved**；严格导入审计 **1360 PE / 13861 导入 / 0 unhandled**；kit 一致性 26 个 DLL 逐字节一致；`runcheck` **6/6**；宿主静默 per-user 安装/运行/卸载 `install-check` 通过）。
2. **上游聚焦 `vitest` 全过**（隔离 Node 24.22.3）：**17 个测试文件通过、2 个跳过（324 通过 / 12 跳过）**，覆盖 `desktop-build-paths`、`desktop-package-environment`、`installer-packaging`、`native-package-builds`、`package-target*`、`prepare-runtime-patches`（该文件默认 5s 超时在本机整库扫描下超时，单独以 `--testTimeout=120000` 复跑 **16/16 通过**）、`primary-runtime-preparation`、`runtime-preparation`、`packaged-runtime-verification`、`pwsh-local`、`cua-windows`、`subprocess-local`。
3. **真机 Windows 7 本轮未能复测（主机不可达）**：`azusa@192.168.0.107:22` ping 不通，原始 TCP 22 可连接但服务端不回 SSH banner 直接关闭（`ssh: Connection closed by 192.168.0.107 port 22` / `kex_exchange_identification: Connection closed by remote host`），`win7 hostprobe` 已将探测证据写入 `reports/manual/win7-unreachable-evidence.txt` 与 `win7-reachability-history.log`。因此本轮未对 `0.4.0-rc.1` 重跑真机 `hostprobe` / `llmprobe` / `upgradeprobe` / `coexistprobe`；上一 pin `c6539eb`（`0.4.0-alpha.1`）连续两轮 `hostprobe` 13/13 与 `llmprobe` 2× PASS、以及 `0.3.0-rc.4` 的四套真机矩阵结论完整保留在下方历史段落。GitHub CI 云端构建的 `v0.1.0+upstream-0.4.0-rc.1` Release 由其 `windows-2022` runner 独立构建并通过自动门禁（发布说明如实标注 CI 范围）。

## 历史结论（pin `c6539ebc8944965a06ebcc78df817f79feaea9fb`，上游 `0.4.0-alpha.1`）

当前上游 pin：`upstream.json` `tracking.pin: "master"`、`tracking.commit: "c6539ebc8944965a06ebcc78df817f79feaea9fb"`（上游 `package.json` 版本 **`0.4.0-alpha.1`**，`master` 已合并 `0.3.0-rc.5`），Electron **`44.11.5`** / 内嵌 Node **`24.22.3`**（与上一 pin 相同）；`scripts/primary-runtime/lock.json` 逐字节未变（Node `24.22.3`、Python `3.12.14`、python-build-standalone `20260901` 均未变）。**11 条补丁全部 `git am --3way` 干净应用、`patch verify` 11 `exact`；重滚后补丁相对旧补丁的 `+`/`-` 代码行净变更为 0 行**（仅提交哈希、blob `index` 与 `@@` 行号偏移头变化），`compat/` 与 `overlay/` 源码未改动。

本地候选安装包 `deepseek-harness-win7-0.4.0-alpha.1-win-x64-unsigned.exe`（构建输出 `D:\dsh-win7-bump-out\`，**502,490,070 字节**，SHA-256 **`37a4297fac2899493d0340d164591c66360650501ce45664a577e54e031161af`**）的实测结论：

1. **真机 Windows 7 SP1 x64（`azusa@192.168.0.107:22`）`win7 hostprobe`：连续两轮 13/13 PASS**（报告 `reports/manual/win7-hostprobe-2026-12-23T12-32-09Z` 与 `win7-hostprobe-2026-12-23T12-35-17Z`，两轮均 `summary={"ok":true,"passed":13,"total":13}`、`installerSha256` 均为 `37a4297fac2899493d0340d164591c66360650501ce45664a577e54e031161af`；覆盖 `preconditions`/`install`/`kit-smoke`/`node`/`python`/`pwsh`/`posix`/`office`/`terminal`/`cli`/`web`/`gui`/`uninstall`；GUI 截图 `win7-hostprobe-2026-12-23T12-35-17Z-shots/gui-shot-2.png` 目视确认完整绘制 logo、标题与「登录 / 添加 API Key」按钮，无弹窗；轮间卸载完整）。
2. **构建机全量门禁全过**：`build dist` **exit 0**（上游 `run-gates` 11 门全过、`smoke-packaged-runtime` Office 文档往返转换通过；`package check` **87 项断言**在解包树与静默安装目录 `.cache/ic` 各全过一遍；6 入口 `win7 graph` **0 unresolved**；导入审计 **1410 PE / 14175 导入 / 0 unhandled**；kit 26 个名称逐字节一致；`runcheck` **6/6**；宿主静默 per-user 安装/运行/卸载 `install-check` 通过）。静态门禁：`patch lint` **11 条 0 错误 0 警告**、`overlay check` **7 文件 0 错误**（对 `c6539eb` 仍满足 additive-only）、`patch verify --fetch=false` **11 exact / 0 conflict**、`check` **4/4**（Win7 面审计 **0 新增风险文件**、`statusFindings` 为空；`win7 symbols` 115 行与真实导出表 0 矛盾）。维护单测 **`53/53` 通过**；kit `kit-smoke` 两种模式（emulation / as-shipped）全 PASS。
3. **上游聚焦 `vitest` 全过**（隔离 Node 24.22.3）：核心 15 个测试文件 **282 通过 / 2 跳过**（`home-paths`、`win32-process` 6 文件、`windows-job`、`update-coordinator`、`desktop-package-environment`、`desktop-build-paths`、`windows-package-preset`、`windows-directory-installer`、`installer-packaging`（12 过 / 2 跳过）、`prepare-package-set`）；另对上游本轮回改过的 `pwsh-local` 3 个测试文件实测 **48 通过 / 1 跳过**（共 3 文件全过）。
4. **本地 OpenAI 模型 `win7 llmprobe`（按用户指定使用 `http://192.168.0.110:8080/v1`，模型 `qwen3.8-flash-next-iq3_xxs`）：连续两轮全 PASS**（报告 `win7-llmprobe-2026-12-23T12-46-19Z` 与 `win7-llmprobe-2026-12-23T12-47-52Z`，两轮均 `summary.ok=true`、`installerSha256` 均为 `37a4297f…`：模型列表 `/v1/models` 成功、精确 token 对话通过 `chatOk=true`、文件工具随机 canary 读取通过 `toolOk=true`、隔离 home 写入成功而官方 `DSH_HOME`/`DSH_AGENTS_HOME` 哨兵零触碰 `homeIsoOk=true`、静默卸载零残留 `UNINSTALL_APP_LEFT=False`；全程干净 `PATH=C:\Windows\System32;C:\Windows`）。补充透明记录：此前对旧模型地址 `.112:8080` 的两次尝试（`win7-llmprobe-2026-12-23T12-37-59Z` 与 `12-39-08Z`，报告文件一并保留在 `reports/manual/`）仅因 `.112` 主机 ping 通但 8080 端口当时未监听（构建机与 Win7 直连均 `connect ECONNREFUSED`）在 `/v1/models` 阶段失败，改用在线的 `.110:8080` 后连续两轮全过，说明新 pin（含上游 `pi-ai 1.11.0` 适配升级）的模型对话与工具调用链路工作正常。本次未重跑 `upgradeprobe`/`coexistprobe`（隔离/升级 NSIS 脚本与 overlay 未变，且补丁 `+/-` 代码行零变化），其上一轮 `0.3.0-rc.4` 真机矩阵结论完整保留如下。GitHub CI 云端构建发布的 Release 安装包由其 runner 独立构建（字节 sha256 与本机包不同属正常），发布前均通过服务端 `digest` 与 `SHA256SUMS.txt` 校验并在发布说明中如实标注自动门禁范围。

## 历史结论（pin `9e7a0955611d0ce6ad198b8b750cbb90ee1d120b`，上游 `0.3.0-rc.4`）

最终 Windows 7 安装包（`deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe`，**502,388,581 字节 / 479.12 MiB**，SHA-256 **`b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8`**）已在真实 **Windows 7 SP1 x64（`6.1.7601`）** 机器（`azusa@192.168.0.107:22`，系统 PowerShell 2.0，机器装有 VxKex-NEXT）上，用**同一个安装包、同一个最终 SHA-256** 把四套一键真机矩阵各自**连续跑通两轮、全部 PASS**：

1. **官方 13 步 `win7 hostprobe`：连续两轮 13/13 PASS**（报告 `reports/manual/win7-hostprobe-2026-12-23T07-38-19Z` 与 `win7-hostprobe-2026-12-23T07-41-41Z`，均 `summary: {"ok":true,"passed":13,"total":13}`，退出码 0，两轮 `installerSha256` 均等于 `b41466ba…`，轮间与结束均确认 `<Root>\app` 完整卸载 `APP_GONE`，截图目视正常）。
2. **局域网本地模型 `win7 llmprobe`（`http://192.168.0.112:8080/v1`，`qwen3.8-flash-next-iq3_s`）：连续两轮全 PASS**（报告 `win7-llmprobe-2026-12-23T07-44-40Z` 与 `win7-llmprobe-2026-12-23T07-46-02Z`，均 `summary.ok=true`：模型列表 HTTP 200、精确 token `DSH_WIN7_LLM_OK`、随机 canary 文件工具读取、隔离 home 写入成功而官方 `DSH_HOME`/`DSH_AGENTS_HOME` 哨兵零触碰、静默卸载零残留）。
3. **升级与全隔离 `win7 upgradeprobe`：连续两轮 15/15 PASS**（报告 `win7-upgradeprobe-2026-12-23T07-26-42Z` 与 `win7-upgradeprobe-2026-12-23T07-32-23Z`，第 2 轮为默认严格 `stopOnFailure` 模式；两轮均 `cleanupOk=true`、`stagingRemoved=true`，`official-audit.json` 全部满足 `officialBaselineMismatches=[]`、`shortcutsIdenticalToBaseline=true`、`pathRestoredByUninstaller=true`、`win7UserDataClean=true`、`payloadLeft=[]`）。覆盖默认 `/S` 落到 `...\Programs\DeepSeek-Harness-win7`、同路径重复原地升级、换路径迁移升级（清掉旧 PATH 项）、真实首版旧包 `340ec249…` 升级到新包（含旧 `OwnerKey` 三值迁移）、旧带空格默认目录原地升级且不另建第二份，卸载后用户 `Path` 由卸载器自身精确还原。
4. **真实官方版（VxKex 适配）与我们免 VxKex 版同机共存 `win7 coexistprobe`：严格模式连续两轮 9/9 PASS**（报告 `win7-coexistprobe-2026-12-23T08-34-59Z` 与 `win7-coexistprobe-2026-12-23T08-43-40Z`，两轮均 `summary.ok=true`、`cleanupOk=true`、`stagingRemoved=true`、`officialLeftInstalled=true`、`officialShortcutKept=true`、`officialDshKept=true`）。官方使用 DeepSeek 官方签名原版安装包（`0.3.0-rc.4`，312,770,288 字节，sha256 `3fecf421897df50603e2a559ca900212b5274d629ab2621dba8c64478a5d2e0f`，签名者 `Hangzhou DeepSeek Artificial Intelligence Co., Ltd.`，Authenticode `Valid`），**不修改官方安装目录或 PE 任何字节**，按 VxKex 原生方式适配：目标 exe VxKex IFEO（`WinVerSpoof=4` Win10、`StrongVersionSpoof=0`）、官方桌面快捷方式指向官方 exe 并写入 `Arguments = --disable-direct-composition --disable-gpu-compositing`、经 VxKex 自带官方启动器 `VxKexLdr.exe` 拉起官方桌面快捷方式（两轮均在第 1 个候选 `(4,0)` 一次通过）。同屏并排实测（两轮数值完全一致）：官方 GUI 主进程加载 **13 个 VxKex 模块**（含 `KexDll.dll`），我们的 Win7 GUI 主进程 **0 个 VxKex 模块**且 `win7fixups.dll` 来自自身安装目录（`maxDiffRatio` 分别为 0.9953 / 0.9972，两窗口并排各自完整绘制欢迎页，两张任务栏图标均已目视确认）。我们的安装、环境变量隔离模型会话、GUI 运行、升级、卸载全过程官方 home/userData/主程序与 `app.asar` 哈希、注册表/IFEO/快捷方式哈希与 `Path` **全部零变化**；卸载我们之后官方仍能经桌面快捷方式在 VxKex 下启动并画出窗口。**目标机当前最终状态已按用户要求保留官方安装与适配后的桌面快捷方式及 IFEO**，我们测试用的安装、注册表键、协议键、真实 `.dsh-win7`/`userData`/updater 缓存、临时环境变量和暂存目录已全部清理干净（经独立 SSH 复核）。

构建机侧同一补丁栈与安装包门禁也全部通过：`build dist` 完整构建退出码 0（上游 `run-gates` 与 `smoke-packaged-runtime` 全过；`package check` 在解包目录和静默安装目录各 **87 项断言全过**；6 入口 `win7 graph` **0 unresolved**；严格导入审计 **1410 PE / 14175 导入 / 0 unhandled**；kit 26 个名称字节一致；`runcheck` **6/6**；宿主静默 per-user 安装/运行/卸载通过）；补丁门禁 `patch lint` **11 项 0 错误 0 警告**（最大 `diffLines` 115）、`patch verify` **11 exact**、`overlay check` 7 文件 0 错误、`check` **4/4**；维护工具单测 `node --test "tests/**/*.test.mjs"` **53/53 通过**；最终补丁栈上游 vitest 聚焦套件 **15 个测试文件全过（282 通过 / 2 跳过）**。所有测试均在 per-user、无 UAC、干净 `PATH=C:\Windows\System32;C:\Windows`（模型/探针测试环境）、不依赖系统预装 Node/Python/Git/pwsh/.NET4.8/UCRT/VC/VxKex 的条件下运行。历史离线证据与各次中间失败迭代的报告均如实保留在 `reports/manual/` 供审计追溯。

## 一、最终交付产物与指纹（历史首版 `0.3.0-rc.4` 详细记录；当前 pin `c6539eb` 结论见上方 `## 当前结论`）

- 安装包路径（构建机）：`D:\dsh-win7-out\deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe`
- 大小：**`502,388,581` 字节（`479.12` MiB）**；`.blockmap` 同步生成（`release prepare` 也会在 `dist/release-meta.json` 记录）。
- SHA-256：**`b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8`** —— 与上述全部最终真机报告 JSON 的 `installerSha256` 逐字符一致（安装包 sha256 在收尾前已从磁盘重新计算复核一致）。
- 免安装解包目录（构建机）：`D:\dsh-win7-out\win-unpacked\` —— `package manifest write` 实测 **10,479 个文件、1,650,427,477 字节**（`reports/package-manifest.json`）。
- 上游与 pin：`upstream.json` `tracking.pin: "master"`、`tracking.commit: "9e7a0955611d0ce6ad198b8b750cbb90ee1d120b"`（上游包版本 `0.3.0-rc.4`）。
- 补丁序列：`patches/series` **11 条**（`10-win7/0001`–`0008` 共 8 个运行时补丁，`20-build/0001`–`0003` 共 3 个构建/安装器补丁）+ 1 个 overlay 基础提交（**7 个** overlay `.ts` 文件，均在 `overlay/ALLOWED_PATHS.json` 声明）。`patch lint` **11 series entries, 0 errors, 0 warnings**，`diffLines` 分别为 `[23, 24, 15, 9, 99, 73, 2, 113, 82, 115, 113]`（全部 ≤120）；`patch verify --fetch=false` **11 exact, 0 need 3way, 0 conflict**。
- 兼容层：kit 共 **26** 个 DLL（`win7fixups.dll` 自研 C 实现 + 25 个完整 `api-ms-*` 前转 DLL，`win7fixups-forward.def` 含 `1165` 个对 Win7 原生宿主函数的前转导出与 `1` 个序数导出），全包 kit/前转副本逐字节一致（`package check` 强制校验）。
- 随包许可文本：根目录 `LICENSE.electron.txt`、`LICENSES.chromium.html`、`UPSTREAM-THIRD_PARTY_NOTICES.txt`、`DSH-WIN7-THIRD_PARTY_NOTICES.txt`（含 YY-Thunks MIT、GCC Runtime Library Exception v3.1、MinGW-w64 runtime notices 全文），以及 PowerShell / CPython / MinGit / LibreOffice 各自许可文件。项目许可证为与 `kimi-code-win7` 一致的 **MITNC-1.0**（`LICENSE` 含两个版权行与逐字 Section 2 NO CLAUDE 排除条款），上游代码保留 MIT（`LICENSES/UPSTREAM-MIT.txt`）。

## 二、升级能力与与官方完全隔离的结论

**Q1：原来机器上安装了我们的 Win7 版，后续运行新版安装包能否正常升级？——能，真机两轮 15/15 矩阵实测通过。**

| 原机器状态 | 运行新版安装包方式 | 实测结果（两轮均通过） |
| --- | --- | --- |
| 已装 Win7 版在路径 `X` | `new-installer.exe /S`（无 `/D=`） | 读取 `HKCU\Software\e0f68cf3-...` 的 `InstallLocation` 在 `X` 原地升级（原子目录替换：`.new-<guid>` → 改名 `.old-<guid>` → 提升为正式目录，旧目录删除）；手动放入的旧垃圾文件随目录替换清除、无 `.old-*`/`.new-*` 残留，用户标记保留，`OwnerKey` 与 `Path` 保持，卸载项恰好 1 个 |
| 已装在旧默认目录 `...\Programs\DeepSeek Harness Win7`（带空格）的首版 `340ec249` | `new-installer.exe /S`（无 `/D=`） | 沿用已登记 `InstallLocation` **在原旧默认路径原地升级**，不在 `...\DeepSeek-Harness-win7` 再装出第二份，卸载项仍 1 个、`UninstallString` 指向该路径 |
| 首版在自定义路径且 PATH 注册写入旧共享 `Software\DeepSeekHarness\Command` | 新版原地升级 | 仅当旧 `Directory` 指向含 `DeepSeek Harness Win7.exe` 的本安装 `bin` 且等于当前 `bin` 时，把 `Directory`/`PathWasAbsent`/`RetainedEntries` 三值迁入 `Software\DeepSeekHarnessWin7\Command` 并删旧键三值，用户 `Path` 项保留；随后卸载只清我们的归属项、不动 legacy 归属键 |
| 想换安装目录到 `Y` | `new-installer.exe /S /D=Y` | 新装到 `Y`，旧目录主程序与 `resources` 清除，旧 `Path` 归属项被旧卸载器清掉（`oldPathRemoved=True`），`InstallLocation` 更新到 `Y` 且卸载项 1 个；再卸载 `Y` 后 `Path` 精确回到基线、Win7 `OwnerKey` 清空 |

**Q2：与官方版本能否完全隔离、同机共存？——能，而且已与「真实官方签名安装包 + 真 VxKex 适配运行」同机实测验证两轮全过。**

- 身份隔离清单：`appId` `dev.deepseek-harness-win7.app`（官方 `com.deepseek.harness`）、显式 NSIS guid `e0f68cf3-0f6d-54ca-ae26-44167b38c760`、卸载键 `...\Uninstall\e0f68cf3-...` 与安装登记键、主程序 `DeepSeek Harness Win7.exe`、桌面/开始菜单快捷方式与卸载显示名 `DeepSeek Harness Win7`、AUMID `dev.deepseek-harness-win7.app`、默认安装目录 `%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7`（仅在全新无登记且无 `/D=` 时改默认）、协议 **`dsh-win7`**（打包与运行期 `setAsDefaultProtocolClient` 均用它，绝不改 `dsh://`）、Electron `userData` `%APPDATA%\DeepSeek Harness Win7`（由 `process.env.APPDATA` 推导，不用启动早期会失败的 `app.getPath('appData')`）、Harness home `~/.dsh-win7` 与专属 `DSH_WIN7_HOME`、agents home `~/.agents-win7` 与 `DSH_WIN7_AGENTS_HOME`、PATH `OwnerKey` `Software\DeepSeekHarnessWin7\Command` 与互斥体前缀 `Global\DeepSeekHarnessWin7.Command.`、updater 与安装包缓存目录 `%LOCALAPPDATA%\DeepSeek-Harness-win7-updater`（覆盖 `AppInfo.prototype.updaterCacheDirName`，根治 NSIS `APP_INSTALLER_STORE_FILE` 往官方缓存目录写同名 `installer.exe` 的问题）。
- 环境变量隔离规则（`chooseWin7Home`）：`DSH_WIN7_HOME`/`DSH_WIN7_AGENTS_HOME` 非空最优先；否则若 `process.env.DSH_HOME`/`DSH_AGENTS_HOME` 与持久注册表（HKCU/HKLM `Environment`）值**不同**（显式单进程传入）则采用；若与持久注册表值相同或为空则回落到隔离默认 `~/.dsh-win7`/`~/.agents-win7`。解析结果同时写回 `process.env` 的 `DSH_HOME` 与 `DSH_WIN7_*` 供上游内部读取；子进程先经上游 `childEnv` 清洗 `DSH_*`，再由 `applyWin7BundledEnv` 补回隔离 home 与内置 PATH。以上在真机上用「临时写 HKCU 持久环境变量 + 真实本地模型会话」和「持久 `DSH_HOME` 直接指向**官方真实 `~/.dsh`**」验证，官方目录哈希零变化、环境精确还原。
- 卸载边界：只删我们的安装目录、Win7 GUID 卸载/登记键、指向我们 exe 的 `dsh-win7` 协议键、我们拥有的 PATH 项（卸载器在删除内置 `pwsh.exe` 之前用内置 `pwsh 7.2.24` 跑 PS5 注册清理脚本）、`%APPDATA%\DeepSeek Harness Win7` 与我们的 updater 缓存；**绝不删** `~/.dsh-win7`（Harness home 永不删）、`%APPDATA%\@deepseek-ai\dsh-desktop`（跳过 `APP_PACKAGE_NAME`）或任何官方项。安装项 `InstallLocation` 归属不符或 `isUpdated` 时按上游生命周期规则保护目录与用户数据。

## 三、构建主机与静态门禁实测（均可复现）

1. `node tools/cli.mjs build dist`（第 5 次干净完整构建，日志 `.cache/build-dist-5.log`）：**exit 0**，任务墙钟 **921.1 s**。上游 `run-gates`（含宿主聚合检查 `tsc-compat -p tsconfig.host.json`、客户端聚合检查、原生助手、bundles、web 构建）11 门全过；`runtime:smoke` 与 `smoke-packaged-runtime`（外部插件路由与安装、Office 技能、DOCX/XLSX/PPTX 转 PDF/渲染/重算）通过。
2. `package check`：解包目录 `D:/dsh-win7-out/win-unpacked` 与静默安装目录 `.cache/ic` **各 87 项断言全部通过**。
3. `win7 graph`：主程序、`node.exe`、`python.exe`、`bash.exe`、`git.exe`、`dsoffice.exe` **6 入口链全部 0 unresolved**；严格导入审计 **1410 个 PE、14175 条导入、0 unhandled**；kit 一致性 **26 个名称逐字节一致**。
4. `runcheck`：解包目录与已安装目录均 **6/6 通过**（Electron-as-Node 24.22.3、内置 `node.exe` 24.22.3 + sqlite、CPython 3.12.14 + numpy 2.3.5/pandas 3.0.1、bash 5.3.20(1)-release、git 2.56.1.windows.2、pwsh 7.2.24）。宿主 `install-check`：静默 per-user 安装 exit 0（无 UAC）、已装目录 `package check`/`runcheck` 通过、静默卸载 exit 0 且主程序移除。
5. 维护工具单测：`node --test "tests/**/*.test.mjs"`：**32 个测试全部通过（0 失败）**，覆盖合成 PE 改写幂等与拒绝、子系统下限、`nodeskip`、`runcheck` 判定、overlay `bootstrapWin7ProcessEnv` no-op、`chooseWin7Home` 三分支优先级、`applyWin7BundledEnv` 子进程 home 恢复、`AppInfo.updaterCacheDirName` Win7 覆盖、`upgradeprobe` UUIDv5/计划/PS `param()` 参数绑定一致性、`coexistprobe` VxKex IFEO 格式/`certutil` 解析/全步骤 PS `param()` 匹配/数组返回与采样契约、以及隔离与升级固定字符串防回归断言。
6. 补丁与 overlay 契约：`patch lint` **11 项 0 错误 0 警告**；`patch verify --fetch=false --report-only` **11 exact, 0 need 3way, 0 conflict**；`overlay check` **7 files, 0 errors**；overlay 与 `work/` 同步差异 **0**；`node tools/cli.mjs check` **4/4 steps passed**（含顺序 `git am --3way` 11/11、API 表与 `win7 symbols` 115 行零矛盾）。`work/` `git status` 干净。
7. 最终补丁栈上游 vitest 聚焦套件（隔离 Node 24.22.3，`PATH` 前置 `System32` 确保 `tar` 用 bsdtar，`--project thread-safe --exclude "**/__nonexistent_exclude__/**"` 强制不被上游 Windows 排除表漏跑）：**15 个测试文件全过、282 通过 / 2 跳过（共 284）** —— `home-paths.spec.ts`（23）、`win32-process` 全部 7 个文件（共 62，含 `ordinary-process.spec.ts` 14 含 4 个 Job 探测新测试）、`subprocess-local` `windows-job.spec.ts`（19）、`update-coordinator`（42）、`desktop-package-environment`（78）、`desktop-build-paths`（12）、`windows-package-preset`（8）、`windows-directory-installer`（8）、`installer-packaging`（12 过 / 2 跳过）、`prepare-package-set`（20）；相关文件 `tsc-b`（含 `sandbox-windows-acl`）与 `oxlint`（0 警告 0 错误）均通过。说明：上游 `local.spec.ts` 在上游 `vitest.config.ts` 中被显式列入 Windows 排除表，绕过排除在宿主运行会得到 31/32（其中 1 项为上游既有 disposal 竞态用例失败，与本次探测改动无关）。
8. 所有 10 个 Win7 远端 `.ps1` 脚本均在**真机 Windows PowerShell 2.0** 上通过 `[scriptblock]::Create` 完整解析（`fail=0, ps=2.0`）；本地 Markdown 链接检查 35 条本地链接跨 19 个文件 0 死链；官方本地 OpenAI 服务 `/models` 在线状态 `loaded` 且支持原生 `tool_calls`。

## 四、真机 Windows 7 SP1 x64 验证明细（四套矩阵各连续两轮 PASS）

真机环境：`azusa@192.168.0.107:22`，Windows `6.1.7601` SP1 x64，系统 `powershell.exe` 为 PowerShell 2.0，装有 VxKex-NEXT（`C:\Program Files\VxKex`、`System32\kexdll.dll`），物理内存约 63.8 GiB。所有被测运行时探针 `PATH` 仅 `C:\Windows\System32;C:\Windows`（或探针指定隔离路径），无系统 VxKex IFEO 过滤命中我们的 exe（`ifeoHits=0 selfKex=0`），全部 per-user 安装无 UAC。

### 4.1 `win7 hostprobe` —— 连续两轮 13/13 PASS

- 第 1 轮报告：`reports/manual/win7-hostprobe-2026-12-23T07-38-19Z.{md,json}`（全任务墙钟约 **163.2 s**，exit 0，`summary={"ok":true,"passed":13,"total":13}`）。
- 第 2 轮报告：`reports/manual/win7-hostprobe-2026-12-23T07-41-41Z.{md,json}`（约 **162.9 s**，exit 0，`summary={"ok":true,"passed":13,"total":13}`；第 1 轮后远端实测 `APP_GONE` 确认从零重装）。
- 两轮报告 `installerSha256` 均为 `b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8`。两轮各步 `detail` 一致核心结论：
  - `preconditions` `OS=6.1.7601 SP=1 arch=AMD64 ifeoHits=0 selfKex=0`；`install` `missing=0` 卸载键 `...\e0f68cf3-0f6d-54ca-ae26-44167b38c760`。
  - `kit-smoke` `delegation=True emulation=True`；`node` `node=True electronNode=True`（`node:sqlite` 42、koffi FFI `GetCurrentProcessId`、`win7fixups.dll` 来自安装目录、0 VxKex 模块）。
  - `python` `exit=0 ucrtFromInstall=True kitLoaded=True`（numpy/pandas/PIL/lxml/docx/xlsx/pptx/sqlite/ssl/lzma、`CopyFile2`、`AddDllDirectory` LIFO 全过）；`pwsh` `pwshOk=True`（7.2.24 自身 UCRT 来自安装目录）；`posix` `bash=True ver=5.3.20(1)-release git=True`；`office` `capabilitiesExit=0 convertExit=0 pdfBytes=32906`；`terminal` `termOk=True`（自然 OS 版本路由管道终端 `PIPE_MARK_42` 往返）。
  - `cli` `versionExit=0 webHelpExit=0 flagsFound=True`；`web` `http=200 htmlOk=True`（token 跳转 cookie 后 200）；`gui` `mainAlive=True maxRenderers=2 visibleWindows=1 kitOk=True ucrtOk=True`（`dsh-win7` 注册，`dsh` 未被改写）；`uninstall` `uninstallExit=0 mainExeGone=True regLeft=0 protocolKeyLeft=False targetDirLeft=False`。
- 截图目视确认：`win7-hostprobe-2026-12-23T07-38-19Z-shots/gui-shot-1.png` 与 `win7-hostprobe-2026-12-23T07-41-41Z-shots/gui-shot-2.png` —— 窗口内完整显示 `deepseek HARNESS` logo、标题与「登录 / 添加 API Key」按钮，无黑屏无错误弹窗。

### 4.2 `win7 llmprobe` —— 本地模型连续两轮 PASS

模型：`http://192.168.0.112:8080/v1`，模型 ID `qwen3.8-flash-next-iq3_s`（局域网直连 `NO_PROXY`），上游 `llm-pi-ai` `openai-completions` `--patch` 路由（不改产品代码）。

| 指标 | 第 1 轮（`win7-llmprobe-2026-12-23T07-44-40Z`） | 第 2 轮（`win7-llmprobe-2026-12-23T07-46-02Z`） |
| --- | --- | --- |
| 总结果 | `summary.ok=true`，exit 0（墙钟 66.5 s） | `summary.ok=true`，exit 0（墙钟 66.7 s） |
| 静默安装 | PASS，14,224 ms | PASS，15,870 ms |
| Win7 直连 `/v1/models` | HTTP 200，`qwen3.8-flash-next-iq3_s` | HTTP 200，模型列出 |
| headless 精确 token 对话 | exit 0，3,516 ms，`DSH_WIN7_LLM_OK` | exit 0，3,603 ms，`DSH_WIN7_LLM_OK` |
| 文件工具随机 canary 读取 | exit 0，5,127 ms，`canaryMatched=true` | exit 0，3,544 ms，`canaryMatched=true` |
| home 隔离断言 `homeIsolation` | `win7HomeExists=true`、`win7HomeEntries>0`、官方 `DSH_HOME`/`DSH_AGENTS_HOME` 哨兵未创建未触碰（`officialTouched=false`） | 同上，`homeIsoOk=true` |
| 静默卸载清理 | PASS，2,113 ms（`UNINSTALL_APP_LEFT=False`） | PASS，2,155 ms（`UNINSTALL_APP_LEFT=False`） |

### 4.3 `win7 upgradeprobe` —— 升级与全隔离连续两轮 15/15 PASS

- 第 1 轮报告：`reports/manual/win7-upgradeprobe-2026-12-23T07-26-42Z.{md,json}`（任务墙钟 325.5 s，步骤耗时和 253.1 s，`cleanup-sentinels` 3.46 s）。
- 第 2 轮（默认严格 `stopOnFailure` 模式）报告：`reports/manual/win7-upgradeprobe-2026-12-23T07-32-23Z.{md,json}`（任务墙钟 341.7 s，步骤耗时和 267.9 s，`cleanup-sentinels` 3.46 s）。
- 两轮均 `summary.ok=true`、`passed=15`、`totalPlanned=15`、`skipped=0`、`cleanupOk=true`、`stagingRemoved=true`，`installerSha256` 与 `b41466ba…` 一致，`oldInstallerSha256=340ec249…`。关键实测值：
  - `default-install`：`C:\Users\azusa\AppData\Local\Programs\DeepSeek-Harness-win7` 落点正确，注册与协议正确，`Path` 未被安装器改动（`pathSame=True`）。
  - `env-isolation` / `ambient-registry-env` / `model-home`：内置 `home-paths` 纯函数 + 真实 Cordis `LocalSubprocessRuntime` spawn `bash.exe`（在 SSH 外层 Job 内自动走 `'fallback'` 通道成功执行）+ 本地模型真实会话，验证 `DSH_WIN7_HOME` 优先、持久注册表官方 `DSH_HOME` 被忽略、显式单进程 `DSH_HOME` 生效、子进程 home 隔离；临时写 HKCU `DSH_HOME`/`DSH_AGENTS_HOME` 在 `finally` 按原值和 `ExpandString` 类型精确还原（`userEnvRestored=True`）。
  - `path-owner`：内置 `pwsh` 驱动 `command-path.ps1` 的 `inspect/install/remove/install`，`OwnerKey` 与互斥体归属 Win7 键，legacy `OwnerKey` 零干扰，`remove` 后 `Path` 精确还原。
  - `gui-isolation`：Session 1 GUI `maxRenderers=2 visibleWindows=1`，隔离 `userData` 生成 21 个条目，`dsh-win7` 指向我们 exe，官方痕迹零变化；截图目视确认正常欢迎页。
  - 升级矩阵：`repeat-upgrade`（`junkGone=True markerKept=True ownerKept=True pathKept=True stale=0`）、`relocate-upgrade`（`locOk=True oldPathRemoved=True`）+ `uninstall-relocated`（`pathSame=True regClean=True`）、`old-custom-install`（真实 `340ec249`）→ `old-to-new-custom-upgrade`（`legacyMigrated=True asarChanged=True newShims=True`）→ `uninstall-upgraded-custom`（`pathRestoredByUninstaller=True legacyOwnerUntouched=True`）、`old-default-to-new-default-upgrade`（旧带空格默认路径原地升级 `noDuplicateNewDefault=True unKeys=1`）、`final-uninstall-audit`（`officialMismatches=0 shortcutsExactBaseline=True userDataClean=True payloadLeft=0 pathRestoredByUninstaller=True`）。
  - 透明说明：旧基线安装包 `340ec249`（早于 `updaterCacheDirName` 隔离修复的历史版本）在 `/D=` 自定义路径安装时自身会把安装包副本写入旧共享缓存目录 `@deepseek-aidsh-desktop-updater`（两轮 `extra.oldPkgWroteSharedUpdaterCache` 分别为 `True`（旧 `/D=` 自定义安装后）与 `False`（新包跑旧默认升级段时））。探针在每次旧包执行后记录这一历史事实并刷新该模拟哨兵目录基线摘要，随后所有**新包**步骤都单独断言 `officialUpdater` 不再变化；测试结束时该模拟目录由清理程序整体移除（已实测远端 `UPD_DIR_ABSENT`）。新包自身在所有安装/升级/卸载步骤中从不写官方 updater 缓存目录。

#### 本轮真机验证抓到并已根治的产品 bug（均在最终安装包 `b41466ba…` 上验证修复）

1. **Win7 外层 Job 下所有普通 `spawn` 报 `AssignProcessToJobObject failed (Win32 5)`**：Win7 无嵌套 Job 且上游 `spawnCurrentTokenJobProcess` 不传 `CREATE_BREAKAWAY_FROM_JOB`；上游 `probeCurrentTokenJobSupport` 只创建空 Job 从不试子进程关联，导致 `probeWindowsJob()` 恒为真、`spawn` 全失败。修复 `10-win7/0008`：在 NT 6.1 探测 `IsProcessInJob`（外加原有空 Job 检查）——在外层 Job 内抛 `Win32Error(AssignProcessToJobObject, 5)` 使 `subprocess-local` 自动选一等 `'fallback'` 通道，在无外层 Job 的普通桌面启动保持原生 `windows-job`；不传 breakaway 保住 SSH 会话外层 Job 生命周期清理语义；不引入每次 spawn 拉起探测子进程的开销。
2. **GUI 启动弹模态 `Error` 对话框卡死（0 渲染器、窗口类 `#32770`）**：截图读取弹窗正文为 `Uncaught Exception: Error: Failed to get 'appData' path at initDesktopWin7Env`——启动早期调用 `app.getPath('appData')` 在重定向/干净环境下 `PathService` 已知文件夹查询失败抛异常。修复 `overlay/apps/desktop/src/win7-process-env.ts`：直接用非空 `process.env.APPDATA`（回退 `join(homedir(),'AppData','Roaming')`）构造隔离 `userData` 路径，不再调用会抛的 `app.getPath('appData')`。
3. **卸载与换路径迁移残留 `OwnerKey\Directory` 和 `Path` 归属项**：根因 `customUnInstall` 先 `Call un.BeginCleanup`（其中 `UninstallPayload` 已删除 `$INSTDIR\resources\runtime\pwsh\pwsh.exe`）再 `Call un.CleanRegistration`，导致 `pwsh.exe` 已不存在而回退到 Win7 系统 PowerShell 2.0 运行 PS5 语法的 `command-path.ps1`（`-notin`/`::new()`/`[ordered]`/`ConvertFrom-Json`）解析失败静默残留。修复：把 `Call un.CleanRegistration` 移入 `un.BeginCleanup` 中 `UninstallPrepare` 与 `$UnRegistered` 安全检查之后、`UninstallPayload` 之前（`20-build/0001` 与 `20-build/0003`）；`-UnownedOnly` 收尾仍按上游放在 `UninstallFinish` 后（`command-path.ps1` `-RemovedInstallation` 要求目录已从磁盘删除）。
4. 更早一轮真机已修复并保留在最终包的隔离漏洞：运行期无条件 `setAsDefaultProtocolClient('dsh')` 劫持官方协议（改为 `dsh-win7`）、`userData` 与官方包名目录共享（改为 `%APPDATA%\DeepSeek Harness Win7` 并在卸载跳过 `APP_PACKAGE_NAME`）、NSIS `APP_INSTALLER_STORE_FILE` 往官方 `@deepseek-aidsh-desktop-updater` 缓存目录写同名 `installer.exe`（改 `AppInfo.updaterCacheDirName` 为 `DeepSeek-Harness-win7-updater`）、未注册环境变量回退不一致（引入 `chooseWin7Home` 注册表比对规则并统一补回子进程环境）。

### 4.4 Win7 Job 容器双上下文实证（`reports/manual/win7-job-context-verification.json`）

在同一最终安装包上对内置 `win32-process` 与 Cordis `LocalSubprocessRuntime` 直接实测（跑完静默卸载、删除远端 `D:\Code\job-mode-probe` 并验证已删）：

- **上下文 A（SSH 会话内，外层 Job，`inOuterJob=true`）**：`probeCurrentTokenJobSupport` 抛出 `Win32Error`（`api=AssignProcessToJobObject`、`win32Code=5`、明确说明 `current process belongs to an outer Job on Windows 7`）；直接调 `spawnCurrentTokenJobProcess` 同样报 Win32 5（证明探测与真实行为严格等价）；但经 Cordis `LocalSubprocessRuntime.spawn` 启动内置 `bash.exe` **exit 0 输出 `BASH_RUN_OK:5.3.20(1)-release`**（自动走 `'fallback'` 通道）。
- **上下文 B（经 WMI `Win32_Process.Create` 由 `WmiPrvSE.exe` 拉起，无外层 Job，`inOuterJob=false`）**：探测**通过**，真实 `spawnCurrentTokenJobProcess` 创建成功且子进程句柄经 `IsProcessInJob` 验证 **`probeChildInJob=true`**（确在 Job 容器内），Cordis `rt.spawn` bash 也 exit 0 —— 证明普通桌面无外层 Job 启动时原生 `windows-job` Job 隔离完整保留。

### 4.5 `win7 coexistprobe` —— 真实官方 VxKex 版 vs 我们免 VxKex 版同机两轮 9/9 PASS

- 官方安装包：`https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe`，`0.3.0-rc.4`，312,770,288 字节，sha256 `3fecf421897df50603e2a559ca900212b5274d629ab2621dba8c64478a5d2e0f`，上传前本地 PowerShell `Get-AuthenticodeSignature` 校验 `Valid` 且签名者含 `DeepSeek`（完整 Subject 记录于报告 `officialSignature`）。
- 官方 VxKex 适配细节（不修改官方安装目录或 PE 字节）：
  1. IFEO：根 `UseFilter=1` + 子键 `VxKex_<16hex>`（后缀按 `kxcfgp.c` 源码说明原实现为随机 DWORD 对，我们用确定性 16 位十六进制同形格式，ntdll 与 VxKex `KxCfgHlp` 按 `FilterFullPath` 匹配），子键值 `FilterFullPath=官方exe`、`VerifierDlls=kexdll.dll`、`GlobalFlag=256`、`VerifierFlags=-2147483648 (0x80000000)`、`KEX_DisableForChild=0`、`KEX_DisableAppSpecific=0`、`KEX_StrongVersionSpoof=0`、`KEX_WinVerSpoof=4`（Win10）——与目标机 VxKex 已适配的 `Kimi Code.exe` IFEO 键结构逐项核对一致。
  2. 桌面快捷方式适配：`DeepSeek Harness.lnk` 的 `TargetPath`/`WorkingDirectory`/`IconLocation` 指向官方 exe，`Arguments` 写入 `--disable-direct-composition --disable-gpu-compositing`。
  3. 启动方式：用 VxKex 自己的启动器 `C:\Program Files\VxKex\VxKexLdr.exe` 传入官方桌面 `.lnk` 路径启动（即 VxKex 右键菜单 `HKCR\exefile\shell\open_vxkex\command` 注册的同一程序，`KxCfgHlp/ctxmenu.c` 源码为 `"VxKexLdr.exe" "%1"`）。原因：官方 Electron 44 主程序 PE `MajorSubsystemVersion=10.0`，未加载 VxKex 的进程直接 `CreateProcess` 会被 Win7 以 Win32 193（`%1 不是有效的 Win32 应用程序`）提前拒绝，IFEO 无法注入；`VxKexLdr` 内部调用 `KexPatchCpiwSubsystemVersionCheck()` 并初始化 VxKex 传播绕过该前置检查。而单独安装/快捷方式参数在 `(WinVerSpoof=4, StrongVersionSpoof=0)` 下解决了 DirectComposition 透明客户区问题，窗口完整绘制欢迎页（客户区像素差 0.9953）。

| 指标 | 第 1 轮（`win7-coexistprobe-2026-12-23T08-34-59Z`） | 第 2 轮（`win7-coexistprobe-2026-12-23T08-43-40Z`） |
| --- | --- | --- |
| 汇总 | `summary.ok=true`，9/9，`cleanupOk=true`，`stagingRemoved=true` | `summary.ok=true`，9/9，`cleanupOk=true`，`stagingRemoved=true` |
| 官方保留/快捷方式/协议 | `officialLeftInstalled=true`、`officialShortcutKept=true`、`officialDshKept=true` | 同左全 true |
| 墙钟 / 步骤耗时和 | 432.8 s / 315.9 s | 430.3 s / 317.1 s |
| `install-official` | PASS（`skippedInstall=true`；首次全新安装该包在上一轮实测 11,258 ms 一次装成到官方默认目录 `...\Programs\DeepSeek Harness`） | PASS（`skippedInstall=true`） |
| `adapt-vxkex-and-test-official` | PASS，47,548 ms，第 1 候选 `(4,0)` 第 1 次尝试即过 | PASS，47,632 ms，第 1 候选 `(4,0)` 第 1 次尝试即过 |
| `official-active-baseline` | PASS（`offProcsGone=True`、`dsh` 指向官方） | PASS（同左） |
| `win7-install-default` | PASS（落 `...\DeepSeek-Harness-win7`，官方全量哈希不变，我们的 exe IFEO 干净） | PASS（同左） |
| `coexist-env-and-model` | PASS（持久官方 `DSH_HOME` 指向官方真实 `~/.dsh` 被忽略，`DSH_WIN7_HOME` 优先生效，官方真实 home 哈希不变，环境还原） | PASS（同左） |
| `coexist-gui-side-by-side` | PASS：我们单独 GUI 官方哈希零变化；双 GUI 并排同屏同时跑全过；`dsh` 归官方、`dsh-win7` 归我们 | PASS（同左） |
| 并排模块与绘制指标（两轮完全一致） | 官方：`vxKexModuleCount=13`、`vxKexSeen=true`、`maxRenderers=2`、`uniqueWindows=1`、`maxDiffRatio=0.9953`；我们：`vxKexModuleCount=0`、`vxKexSeen=false`、`kitFromOwnDir=true`、`maxRenderers=2`、`uniqueWindows=1`、`maxDiffRatio=0.9972` | 与第 1 轮数值完全相同 |
| `coexist-upgrade-win7` | PASS（官方在场下旧 `340ec249` → 新 Win7 升级，`asarChanged=True`、`win7UnKeys=1`、`officialFullUnchanged=True`） | PASS（同左） |
| `coexist-uninstall-win7-verify-official` | PASS（卸载我们后键/`Path`/`userData`/updater 缓存全清，官方全量哈希不变；再经快捷方式启动官方 `vxKexModuleCount=13`、窗口绘制正常） | PASS（同左） |

- 截图目视确认：两轮并排截图（`win7-coexistprobe-2026-12-23T08-34-59Z-files/coexist-side-by-side-shot-1.png` 与 `win7-coexistprobe-2026-12-23T08-43-40Z-files/coexist-side-by-side-shot-2.png`）均显示左右两个 `DeepSeek Harness` 窗口并排、互不遮挡、均完整绘制 logo/标题/按钮、任务栏两个独立鲸鱼图标；`official-after-win7-uninstall-shot-1.png` 显示卸载我们后官方窗口仍完整渲染。
- 独立 SSH 终态审计（探针之外另跑）：官方 exe 与官方 `~/.dsh` 存在；桌面 `DeepSeek Harness.lnk` 目标与 `Arguments` 适配参数正确；HKLM IFEO `DeepSeek Harness.exe` `UseFilter=1` 且子键 `VxKex_8B6B31EC0389E7BE` 值正确（`spoof=4 strong=0 vd=kexdll.dll vf=-2147483648`）；`HKCU\Software\Classes\dsh\shell\open\command` 值为 `"C:\Users\azusa\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe" "%1"`；`IFEO\DeepSeek Harness Win7.exe` 键不存在；我们的两个默认安装目录、Win7 GUID 安装/卸载键、`dsh-win7` 协议键、真实 `C:\Users\azusa\.dsh-win7`、`%APPDATA%\DeepSeek Harness Win7`、`%LOCALAPPDATA%\DeepSeek-Harness-win7-updater` 全部不存在；`HKCU\Environment` `DSH_HOME` 为空（已还原）；`<dest>\coexist-probe` 与 `<dest>\upgrade-probe` 均不存在，`D:\Code` 下无遗留实验目录；官方进程测试后已正常关闭（`OFF_PROCS_ALIVE=0`），双击桌面快捷方式即可随时启动官方。

## 五、平台硬边界（如实声明，非人为降版）

1. **PowerShell 7.2.24 LTS**：上游 .NET 7+（PowerShell 7.3+）已移除 Win7 支持，7.2.24 LTS 是上游支持 Win7 的最高版本；只内置一份官方便携原字节版本在 `resources/runtime/pwsh/`（自带其微软 UCRT，不装 MSI、不写系统目录、不整两套）。
2. **Computer Use（Windows CUA）**：上游 `dsh-cua-windows` 二进制自身硬性要求 Win10 build 19041+（真机打印 `UNSUPPORTED` 并退出 `-1`）；Win7 构建通过 `cua.patch.yml` `disabled` 与 `cua-windows` `apply` 干净禁用。
3. **交互式终端**：Win7 内核无 `condrv.sys`（ConPTY 驱动），pre-Win10 内核自动路由到 `PipeTerminalHandle`（交互输入输出与进程树终止可用；`inspectActivity` 诚实返回 `unknown`/`idle`，不提供控制台屏幕缓冲 API）。
4. **外层 Job 内子进程包含边界**：OpenSSH 会话、计划任务等外层非 breakaway Job 内，Win7 不支持嵌套 Job，自动使用上游一等 `'fallback'` 直接子进程通道（与 macOS 同级通道）：stdio、环境、取消与直接子进程退出码正常，但不提供我们自己的原子 Job `kill-on-close` 句柄式整树关闭（外层 Job 自身仍约束会话结束清理）；普通桌面无外层 Job 启动时保留原生 `windows-job` Job 容器隔离。为不破坏 SSH/任务外层生命周期清理，刻意不传 `CREATE_BREAKAWAY_FROM_JOB`。
5. **官方自动更新关闭与安装器来源**：Win7 构建禁用官方自动更新（防止官方更新器覆盖 Win7 补丁二进制）；升级通过运行更新的 `deepseek-harness-win7` 安装包完成。
6. **MinGit 最小包工具清单透明说明**：上游 MinGit 2.56.1.2 最小包自身不含 `base64.exe`/`sha256sum.exe`（我们没有删任何文件，`usr/bin` 有 58 个 `.exe`：bash 5.3.20、`awk`/`sed`/`grep`/`cp`/`mv`/`rm`/`ls`/`find`/`xargs`/`sort`/`tr`/`head`/`tail`/`diff` 等核心工具齐全，哈希可用 `git hash-object` 或 PowerShell/Node `crypto`，`printf` 为 bash 内建恒可用）。`base64` 曾被探针脚本误用后已改内建 `printf` 并真机通过。
7. **版本策略严格遵守「绝不为兼容降版」**：MinGit **2.56.1.2**（bash **5.3.20**、git **2.56.1.windows.2**）、Node **24.22.3**、CPython **3.12.14** + 锁定现代 Python 轮子、Electron **44.11.5**（内嵌 Node **24.22.3**）全部保持上游锁定现代版本；Win7 API/导入/PE 子系统下限缺口由 `win7fixups.dll` kit、`api-ms-*` 前转、导入重定向、`nodeskip` 分支改写与 DWM/安装器回退层吸收。
8. **VxKex 源码使用边界**：仅借鉴其行为/配置格式与 PE/IFEO 公开机制（阅读源码理解 `UseFilter`/`FilterFullPath`/`KEX_*`/`VxKexLdr`），**未把任何 VxKex C 代码复制进 `win7fixups.c`**；我们运行产物完全不依赖 VxKex。官方 VxKex 适配用的也是目标机上已安装的 VxKex 原生组件（仅测试对照用途，由用户指定验证）。

## 六、历史证据与一键复验命令

- 历史离线不可达证据（用户关机期间记录，仅做 TCP/SSH 探测未写远端）与历次中间迭代报告（含失败步骤的 `detail`/`extra`、截图和根因修复过程）全部保留在 `reports/manual/`：
  - `win7-unreachable-evidence.txt`、`win7-connectivity-multiprobe.txt`、`win7-reachability-history.log`；
  - 本轮真机迭代中间报告（`upgradeprobe` 旧轮、`coexistprobe` 前 3 轮失败报告）均保留用于完整审计追溯；所有失败轮结束时都执行了远端清理（验证我们的安装/键/临时环境变量已清理）。
- 在补丁项目根目录一键复验（需要 `x86_64-w64-mingw32-gcc` 在 `PATH` 上供 `hostprobe` 构建 kit；推荐用项目 `.cache/toolchain/node-v24.22.3/node.exe` 或兼容 Node 运行维护 CLI；局域网模型地址直连，无需代理）：

```sh
# 1) 官方 13 步矩阵（两轮连跑示例）
node tools/cli.mjs win7 hostprobe --installer D:/dsh-win7-out/deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe
node tools/cli.mjs win7 hostprobe --installer D:/dsh-win7-out/deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe

# 2) 本地 OpenAI 模型矩阵（两轮连跑）
node tools/cli.mjs win7 llmprobe --base-url http://192.168.0.112:8080/v1 --model qwen3.8-flash-next-iq3_s --installer D:/dsh-win7-out/deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe

# 3) 升级与官方痕迹隔离 15 步矩阵（--old-installer 可省略，默认找 .cache/old-installer-340ec249.exe）
node tools/cli.mjs win7 upgradeprobe \
  --installer D:/dsh-win7-out/deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe \
  --old-installer .cache/old-installer-340ec249.exe \
  --base-url http://192.168.0.112:8080/v1 --model qwen3.8-flash-next-iq3_s

# 4) 官方 VxKex 版 vs 我们免 VxKex 版同机共存 9 步矩阵（结束时保留官方安装、适配快捷方式与 IFEO）
node tools/cli.mjs win7 coexistprobe \
  --official-installer .cache/official/dsh-latest-windows-x64.exe \
  --installer D:/dsh-win7-out/deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe \
  --old-installer .cache/old-installer-340ec249.exe \
  --base-url http://192.168.0.112:8080/v1 --model qwen3.8-flash-next-iq3_s
```

注意：`upgradeprobe` 与 `coexistprobe` 运行期间不要并发启动第二个探针或占用同一 Win7 桌面会话；`coexistprobe` 会修改/保留官方桌面快捷方式的适配参数与官方 exe 的 VxKex IFEO 并在结束时把官方留在已安装状态，不会卸载官方。目标机 `WIN7_DEST` 默认 `D:\Code\deepseek-harness-win7-test`（强制 `D:\Code\` 下且不含空格）。
