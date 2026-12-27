# Windows 7 沙箱 Session 0 限制证据 — 2026-12-27

- 主机：`azusa@192.168.0.107:22`，Windows 7 SP1 x64（`6.1.7601`）
- 目的：确认修复 0010（外层 Job 回退）后，沙箱 runner 在 SSH/Session 0 下仍失败的原因。

## 对比矩阵

| 启动方式 | 会话 | 沙箱模式 | 子进程 | 结果 |
| --- | --- | --- | --- | --- |
| Scheduled Task `/IT`（交互桌面） | Session 1 | workspace-write | `pwsh.exe` 写工作区 | exit 0，写入成功 |
| Scheduled Task `/IT`（交互桌面） | Session 1 | workspace-write | `pwsh.exe` 写 `C:\Windows\Temp` | exit 1，Access denied |
| Scheduled Task `/IT`（交互桌面） | Session 1 | read-only | `pwsh.exe` 写工作区 | exit 1，Access denied |
| SSH（OpenSSH 外层 Job） | Session 0 | workspace-write / read-only | `cmd.exe` / `pwsh.exe` / `where.exe` / `hostname.exe` / `findstr.exe` / `powershell.exe` (PS2) | 全部 `3221225794 (0xC0000142 STATUS_DLL_INIT_FAILED)` |
| WMI `Win32_Process.Create`（脱离 SSH Job） | Session 0 | workspace-write / read-only | 同上 | 全部 `3221225794 (0xC0000142)` |

## 结论

- 0010 修复已消除「外层 Job 下 `AssignProcessToJobObject` Win32 5」失败；外层 Job 不再是阻断点。
- Session 0（服务会话）中，低完整性受限令牌子进程在 DLL 初始化阶段失败（连 `hostname.exe` 这类纯控制台程序也失败），属于 Windows 7 Session 0 窗口站/会话对象访问限制；交互式 Session 1（桌面应用正常使用场景）沙箱完全正常。
- 影响范围：仅通过 SSH/服务会话运行 headless CLI 且需要沙箱子进程的场景；桌面应用（Session 1）不受影响。如需在 Session 0 的 headless 场景执行命令，可显式使用 `DSH_PERMISSION_MODE=danger-full-access`（绕过沙箱）。
