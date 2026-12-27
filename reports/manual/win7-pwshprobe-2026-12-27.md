# Windows 7 真机 Agent pwsh 工具探针 — 2026-12-27

- 主机：`azusa@192.168.0.107:22`，Windows 7 SP1 x64（`6.1.7601`）
- 安装包：`deepseek-harness-win7-0.4.0-rc.1-win-x64-unsigned.exe`（本地最终构建，SHA-256 `e650543380e243953bf6129efba20af6d0908a2f7767a5dee70e2bbc132403bb`）
- 运行方式：交互式 Session 1（Scheduled Task `/IT`），headless profile，`DSH_PERMISSION_MODE` 默认 `workspace-write`（受限令牌沙箱），clean `PATH=C:\Windows\System32;C:\Windows`，隔离 `DSH_WIN7_HOME`/`DSH_WIN7_AGENTS_HOME`。
- 本地模型：`http://192.168.0.110:8080/v1`，模型 `qwen3.8-flash-next-iq3_xxs`。
- 任务：`Use your PowerShell (pwsh) tool to read the file canary.txt in the current working directory. Reply with ONLY its exact content and nothing else.`（canary 为随机值，不在 prompt 中）

## 结果：连续两轮 PASS

| 轮次 | 结果 | 证据 |
| --- | --- | --- |
| 第 1 轮 | PASS | 模型调用 `pwsh` 工具（`Get-Content canary.txt -Raw`），会话日志 `tool/call name=pwsh`、`job/registered kind=pwsh`、`job/settled status=completed`，`tool/result` 返回随机 canary `CANARY_53658452501a047f`；最终回复与该 token 一致，退出码 0。 |
| 第 2 轮 | PASS | 同流程，canary `CANARY_03aa883463cce600`，`pwshprobe-result.json` 记录 `ok=true,status=0,elapsedMs=8180,dshHomeFiles=7,pwshMentionedInSessions=1`。 |

原始 JSON：`win7-pwshprobe-2026-12-27.json`。

结论：Win7 交互桌面下，Agent 默认 Windows shell 工具（pwsh）+ 内置 pwsh 7.2.24 + Windows ACL 沙箱（workspace-write）+ 本地 OpenAI 模型工具调用链路端到端可用。
