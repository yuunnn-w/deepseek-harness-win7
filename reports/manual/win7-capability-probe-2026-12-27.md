# Windows 7 真机能力综合探针 — 2026-12-27

- 主机：`azusa@192.168.0.107:22`，Windows 7 SP1 x64（`6.1.7601`）
- 安装包：`deepseek-harness-win7-0.4.0-rc.1-win-x64-unsigned.exe`（本地最终构建，502,059,730 字节，SHA-256 `e650543380e243953bf6129efba20af6d0908a2f7767a5dee70e2bbc132403bb`）
- 上游 pin：`a27af8b2726eccfcbffc1c79b5100248bb81bc`（`0.4.0-rc.1`）
- 运行方式：交互式 Session 1（Scheduled Task `/IT`，与桌面应用相同的用户会话），clean `PATH=C:\Windows\System32;C:\Windows`，隔离 `USERPROFILE`/`APPDATA`/`TEMP`/`DSH_WIN7_HOME`。
- 原始结果：`win7-capability-probe-2026-12-27.json`（20 项检查全部 `ok: true`，`CAP_PROBE_DONE ok=true`；连续两轮结果一致）。

## 检查结果（20/20 PASS）

| 能力 | 结果 | 关键实测值 |
| --- | --- | --- |
| 环境 | PASS | 内嵌 Node `24.22.3` / Electron `44.11.5`，x64 |
| Python 14 个预置包 | PASS | `numpy 2.3.5`、`pandas 3.0.1`、`Pillow`、`lxml`、`python-docx`、`python-pptx`、`openpyxl`、`XlsxWriter`、`pypdf`、`python-dateutil`、`six`、`tzdata`、`typing_extensions`、`et_xmlfile` 全部可导入 |
| pip | PASS | `pip 26.2.1`（Python 3.12） |
| venv 创建 | PASS | `python -m venv` 成功，venv 内 pip `25.0.1` 可用 |
| pnpm | PASS | `pnpm 11.28.5` |
| pnpm 离线本地依赖安装 | PASS | `pnpm install --offline` 安装 `file:./dep` 成功，`require('local-dep') === 'LOCAL_DEP_OK'` |
| sharp 图像处理 | PASS | libvips `8.18.7`，创建 16×16 PNG → resize 8×8 → metadata 校验通过 |
| node-pty 原生模块加载 | PASS | 导出 `native/spawn/fork/createTerminal/open` |
| koffi FFI | PASS | `user32!GetSystemMetrics(0)` 返回 1920 |
| directory-picker-native 模块导入 | PASS | 导出 `default/pickNativeDirectory`（`SetThreadDpiAwarenessContext` 缺失时 try/catch 回退） |
| 文件关联查询（`nativeFileApplications`） | PASS | 返回 11 个处理器：记事本、写字板、Notepad3、Firefox 等（修复 0009 后） |
| host-environment 遥测采集 | PASS | `os_version_full=6.1.7601.27366`、`os_build=7601`、`os_arch=x64`、`cpu_physical_core_count=12`、`missing_fields={}`（修复 0005 后） |
| `dsh-win7://` 协议注册 | PASS | `HKCU\Software\Classes\dsh-win7\shell\open\command` = `"D:\Code\dsh-win7-cua\DeepSeek Harness Win7.exe" "%1"`（GUI 启动后注册） |
| CLI shim | PASS | 根目录 `dsh-win7.cmd --version` 与 `resources\runtime\cli\bin\dsh-win7.cmd --version` 均输出 `0.4.0-rc.1` |
| PS2 版本查询 | PASS | `{"major":6,"minor":1,"build":"7601","revision":27366}` |
| PS2 CPU 查询 | PASS | `[{"cores":8,"architecture":9},{"cores":4,"architecture":9}]`（合计 12 核） |
| PS2 默认文档目录 | PASS | `%USERPROFILE%\Documents` 回退（`D:\Code\dsh-win7-cua\cap\probe\Documents`） |
| 沙箱 pwsh workspace-write | PASS | 可在工作区写文件 `PWSH_SB_OK` |
| 沙箱 pwsh 越界写入 | PASS | 写 `C:\Windows\Temp\...` 被拒绝（`Access to the path ... is denied`） |
| 沙箱 pwsh read-only | PASS | 可执行 `Write-Output`，写工作区被拒绝 |

## 其他真机实测（同轮）

- **GUI 启动 + 协议注册**：`win7 hostprobe` 13/13 PASS（含 `gui` 步骤）；另在 Session 1 启动应用 18 秒，主进程存活，注册表出现 `dsh-win7` 协议键（见 `proto-result.txt`）。
- **Agent headless pwsh 工具端到端**：本地 OpenAI 模型 `qwen3.8-flash-next-iq3_xxs`（`http://192.168.0.110:8080/v1`），headless profile + `workspace-write` 沙箱；模型实际调用 `pwsh` 工具执行 `Get-Content canary.txt -Raw`（会话日志 `tool/call` name=`pwsh`、`job/settled` completed），回复随机 canary 与文件内容一致。连续两轮 PASS（`win7-pwshprobe-2026-12-27.json`）。
- **PATH 命令注册/移除**：`command-manager.js inspect` → `install`（PATH 前插 `resources\runtime\cli\bin`，写入归属键）→ `remove`（精确还原原 PATH），流程 PASS。
- **open-in-app 图标提取（PS2 脚本）**：`ExtractAssociatedIcon(notepad.exe)` → 生成 2,653 字节 PNG，exit 0。
- **Windows ACL 沙箱（Session 1）**：cmd/pwsh 在 `workspace-write` 可写工作区与私有 temp、写 `C:\Windows\Temp` 被拒；`read-only` 写工作区被拒。修复 0010 后，外层 Job 下也可回退跳过内层 Job 分配（但 Session 0 见下）。

## 已知 Win7 平台限制（实测证据）

1. **Session 0（SSH/服务会话）无法运行受限令牌沙箱子进程**：通过 SSH（OpenSSH 外层 Job）与 WMI（Session 0 但脱离 SSH Job）分别运行沙箱矩阵，`cmd.exe`、`pwsh.exe`、`powershell.exe`（PS2）、`where.exe`、`hostname.exe`、`findstr.exe` 全部以 `3221225794 (0xC0000142 STATUS_DLL_INIT_FAILED)` 退出；相同沙箱在交互式 Session 1 全部正常。这是 Win7 服务窗口站/会话对象对低完整性受限令牌的限制；桌面应用运行在交互式 Session 1 不受影响。SSH/CI 下的 headless CLI 若需执行命令，可使用 `DSH_PERMISSION_MODE=danger-full-access` 或改在交互式会话运行。
2. **MSYS/Git Bash 在写限制受限令牌下无法启动**：`bash.exe/sh.exe` 在沙箱内报 `couldn't create signal pipe, Win32 error 5`（MSYS 信号管显式 DACL 不含受限令牌的 restricting SID；参见 `dsh-win-gitbash#10`、`microsoft/mxc#1061`）。上游 Windows 构建默认禁用 bash 工具、使用 pwsh 工具（`tool-pwsh` + `pwsh-sandbox`），因此不影响默认 Agent 工作流；沙箱外（`hostprobe posix`、终端、Git 操作）bash 5.3.20/git 2.56.1 正常。已验证 Git for Windows `v2.98.0-rc1` 的 msys2-runtime PR #148 只修复 AppContainer 而非 restricted token，`msys-sandbox-compat` shim 在 Win7 也无法启动（退出 1），因此未升级/引入。
3. **CUA（电脑操作）不可用**：见 `win7-cua-assessment.md`（net48 依赖裸 Win7 缺失、WinRT GraphicsCapture/combase 缺失、DPI/AUMID/AppsFolder 缺失、D3D12/DirectComposition 缺失）。当前构建按上游 Win7 策略干净禁用，不影响其他能力。
