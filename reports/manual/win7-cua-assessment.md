# Windows 7 上 dsh 电脑操作能力（CUA）评估

- 评估日期：2026-12-27（Asia/Shanghai）
- 目标机器：`azusa@192.168.0.107:22`，Windows 7 SP1 x64（`6.1.7601`）
- 被测安装包：`deepseek-harness-win7-0.1.0+upstream-0.4.0-rc.1` 系列构建（上游 pin `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`）
- 结论：**当前上游 CUA（Computer Use）无法在裸 Windows 7 SP1 x64 上运行，且不属于可用小补丁适配的范围；本项目的既有策略（Win7 构建中干净禁用 CUA 插件）是正确的，继续保持禁用。**

## 1. 真机直接观测

在 Win7 真机安装发布包后，直接运行随包分发的三个 CUA 相关 helper：

| 组件 | 真机结果 |
| --- | --- |
| `dsh-cua-windows.exe`（`@deepseek-ai/dsh-cua-windows/native/bin/win-x64/`） | 输出 `UNSUPPORTED: Windows CUA requires Windows 10 build 19041 or later`，退出码 `-1`（255）。 |
| `dsh-app-cast-helper.exe`（同目录） | 直接运行退出码 `3`（WinRT `winrt::init_apartment` / `Windows.Graphics.Capture` 初始化失败，无输出）。 |
| `dsh-cua-animator.exe`（`@deepseek-ai/dsh-cua-animations/native/bin/win32-x64/`） | 进程可启动但依赖 D3D12 + DirectComposition；Win7 无 `d3d12.dll` / `dcomp.dll`，窗口边框渲染不可用。 |

说明：测试机本身装有 .NET Framework 4.8（`HKLM\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full\Release = 0x80eb1`），因此 `dsh-cua-windows.exe` 能走到程序自身的版本检查；裸 Win7 SP1 没有 .NET Framework 4.8，该 helper 连 CLR 都无法启动。

## 2. 运行时依赖与 Win7 缺失项（真机 `LoadLibrary` / `GetProcAddress` 实测）

| 依赖 | 来源/用途 | Win7 实测 |
| --- | --- | --- |
| .NET Framework 4.8 | `dsh-cua-windows.exe.config` 声明 `<supportedRuntime version="v4.0" sku=".NETFramework,Version=v4.8" />`；`CuaWindows.csproj` 目标 `net48`，发布产物未内置 CLR | 裸 Win7 SP1 无 .NET 4.8；.NET Framework 4.x 不能像 .NET 10 那样 app-local 自包含部署，需管理员系统级安装，违反本项目「无管理员/UAC、单目录自包含」约束 |
| `combase.dll`（WinRT） | `RoInitialize`/`RoUninitialize`、`RoGetActivationFactory`、`WindowsRuntimeMarshal` | **缺失** |
| `shcore.dll` | `GetDpiForMonitor`（`Win32.cs` 与 `cua-animations`） | **缺失** |
| `user32!GetDpiForWindow` | `Windows.cs` 窗口几何、`Input.cs` 坐标换算 | **缺失** |
| `user32!SetThreadDpiAwarenessContext` | `Dispatchers.cs` 的 MTA/STA 线程启动时无条件调用 | **缺失** |
| `kernel32!GetApplicationUserModelId` | `DesktopWindows.cs` 读取进程 AUMID | **缺失** |
| `shell:AppsFolder`（CLSID `{4234D49B-0245-4DF3-B780-3893943456E1}`） | `DesktopWindows.ReadAppsFolder`（`cua.findApps`/`listApps` 应用目录） | **未注册** |
| `d3d12.dll` / `dcomp.dll` | `cua-animations` 窗口边框 D3D12 + DirectComposition | **缺失** |
| `uiautomationcore.dll` / `shell32!SHGetPropertyStoreForWindow` / `dwmapi!DwmGetWindowAttribute` | UI Automation、属性存储、窗口边界 | 存在（这些部分本身可用） |

## 3. 上游源码中的硬依赖（`packages/computer-use/` @ `a27af8b`）

- `cua-windows/native/entry/Program.cs`：入口第一行 `if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 19041)) throw new NativeFailure("UNSUPPORTED", "Windows CUA requires Windows 10 build 19041 or later");`。
- `cua-windows/native/entry/Dispatchers.cs`：`MtaDispatcher` 启动线程无条件调用 `Win32.RoInitialize(1)`（`combase.dll`）与 `Win32.SetThreadDpiAwarenessContext(-4)`；`StaDispatcher` 同样调用 `SetThreadDpiAwarenessContext(-4)`。即便绕过 `Program.cs` 的版本检查，helper 也会在线程初始化阶段因缺少导出/ DLL 而失败。
- `cua-windows/native/entry/WindowCapture.cs`：截图完全依赖 WinRT `Windows.Graphics.Capture`（`GraphicsCaptureItem`、`Direct3D11CaptureFramePool`、`Windows.Graphics.Imaging.BitmapEncoder`、`Windows.Storage.Streams`），并直接 P/Invoke `combase.dll!RoInitialize` / `RoGetActivationFactory`；`GraphicsCaptureSession.IsSupported()` 在 Win7 无可用实现。
- `cua-windows/native/entry/DesktopWindows.cs`：应用目录通过 `ShellObject.FromParsingName("shell:AppsFolder")` 枚举；窗口/进程标识调用 `GetApplicationUserModelId`。
- `cua-windows/native/entry/Win32.cs`：静态声明 `GetDpiForWindow`、`SetThreadDpiAwarenessContext`、`shcore.dll!GetDpiForMonitor`、`combase.dll!RoInitialize`、`GetApplicationUserModelId`。
- `cua-windows/native/entry/SharedJob.cs`：helper 依赖命名 kill-on-close Job 与 `CreateProcessAsUserW` 语义；在 Win7 嵌套 Job 限制下还需额外回退。
- `app-cast/native/windows/Main.cpp` / `Graphics.h`：C++/WinRT `winrt::init_apartment` + `Windows.Graphics.Capture`，无 Win7 路径。
- `cua-animations/native/windows/animator/*`：`net48` + WPF/WinForms + D3D12 + DirectComposition + `shcore`/`SetThreadDpiAwarenessContext`。

## 4. 为什么不做「Win7 适配」补丁

1. **裸 Win7 的 .NET Framework 4.8 缺口**：上游 helper 是框架依赖的 `net48`。在裸 Win7 SP1 上运行它，必须先系统级安装 .NET Framework 4.8（需要管理员权限、写入系统目录/注册表，并可能要求 KB 前置补丁），违反项目「per-user 安装、无管理员/UAC、不写 System32、单目录自包含」的硬约束。
2. **WinRT 截图不可用**：`Windows.Graphics.Capture` 是 Windows 10 1803+ 的 WinRT API；Win7 没有 `combase.dll`/WinRT 激活工厂。要让截图在 Win7 工作，必须把 `WindowCapture` 整段替换为 GDI `PrintWindow`/`BitBlt` + 图像编码实现，并处理窗口遮挡、DPI、最小化等语义。
3. **应用发现与标识**：`shell:AppsFolder` 与 `GetApplicationUserModelId` 在 Win7 缺失，需要改写为开始菜单/注册表/Shell 关联枚举与进程路径标识，涉及权限与身份语义。
4. **输入与 DPI**：`GetDpiForWindow`/`SetThreadDpiAwarenessContext`/`GetDpiForMonitor` 全部缺失，需要为 Win7 提供系统 DPI 回退并验证坐标换算。
5. **配套 helper**：`dsh-app-cast-helper.exe`（WinRT 捕获）与 `dsh-cua-animator.exe`（D3D12/DirectComposition）均无法在 Win7 运行，需要在 `cua.patch.yml` 里分别禁用/降级。
6. **.NET 10 自包含重写也不轻松**：上游 `CuaWindows.csproj` 依赖 `Microsoft.Windows.SDK.Contracts`、`WindowsAPICodePack`、WPF/WinForms、`System.Windows.Automation`（.NET Framework 专属）；迁移到 .NET 10 自包含需要替换 UIAutomationClient（改用 COM `IUIAutomation`）、Shell/AppsFolder、图标提取、窗口捕获等，属于 fork 级重写，不是本补丁项目「最小补丁 + 兼容层」可维护的范围。
7. **上游明确把 19041 作为硬门槛**：`Program.cs` 直接 fail-closed，上游未提供任何 Win7 路径；强行开启只会产生不可用/不稳定的半残功能。

## 5. 当前构建的处置（已验证）

- `packages/bundle/web-app/cua.patch.yml` 在 `DSH_WIN7_COMPAT === '1'` 时关闭 `cuaEnabled`，`ui-cua`、`cua-windows`、`app-cast`、`cua-animations`、`frame-forwarding` 均不加载。
- `packages/computer-use/cua-windows/src/index.ts` 的 `apply()` 在 `DSH_WIN7_COMPAT === '1'` 时记录日志并提前返回，作为第二道保护。
- 真机 `hostprobe` 的 `gui` 步骤（13/13 全过）确认桌面应用在无 CUA 插件的情况下正常启动、渲染并退出；`llmprobe` 与 `pwsh` 工具探针确认其余 Agent 能力不受影响。
- 未发现因 CUA 禁用而产生的错误弹窗、崩溃或启动阻塞。

## 6. 结论与建议

- **结论**：Win7 上 dsh 的 CUA 电脑操作能力当前不可用，且无法通过小补丁/兼容层可靠启用；需要上游提供 Win7 专用 provider 或一次 fork 级重写（自包含 .NET 运行时 + GDI 截图 + COM UIA + Win7 应用发现/DPI/Job 适配）。
- **建议**：保持 Win7 构建中禁用 CUA（现状）；若未来上游提供跨平台/Win7 CUA provider，再按「feature gate → overlay → patch → PE 兼容层」顺序接入并补充真机矩阵。用户文档中明确说明「Win7 版不提供电脑操作（CUA）能力，其余 Agent/终端/文件/模型能力可用」。
