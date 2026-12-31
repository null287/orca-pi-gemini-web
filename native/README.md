# 可选的原生用量菜单

本机已勾选 Gemini Web 时，首次读数到达前，底栏和「所有智能体」会显示「加载中」。没有取到读数时显示「刷新失败」，展开右侧面板可点「刷新额度」。恢复后替换成实际读数。手动隐藏的入口保持隐藏。

常规安装使用独立的 Pi Web Meter 插件。保留已启用的插件，官方桌面程序升级后仍可通过底栏查看额度。若看不到读数，先确认插件已启用，再点「立即刷新」核对两个窗口。不要重复登录或覆盖原有数据目录。

自行构建 Orca 时，可以在「使用量 → 所有智能体」中加入 Gemini Web，查看双额度、切换账号及查看近期变化。脚本根据源码提交选择 [1.4.324](https://github.com/stablyai/orca/tree/d785a30f152398afcc3be6f59f7c3c41b3a38d4c)、[1.4.327](https://github.com/stablyai/orca/tree/34283ef696c52425cdcc9b72a966585890ca8aef) 或 [1.4.329](https://github.com/stablyai/orca/tree/5295be1d143c49f3fa2756b27820b05b69a9fdff) 补丁。1.4.329 使用上游的共享用量通道清单，保留原有的七个 Gemini Web 调用和 WSL 启动后的刷新行为。其他提交会在写入前停止，独立插件仍可单独使用。官方更新不会自动保留自行构建的原生菜单。

## 先检查，再应用

准备一个单独的干净 Orca 源码目录，切换到上述提交。不要在安装目录或日常工作的仓库上运行。以下命令在本项目根目录执行，参数为那个独立源码目录。

```powershell
node native/patch.mjs check D:\src\orca
node native/patch.mjs apply D:\src\orca
```

按该版本上游的贡献指南安装构建依赖，运行上游测试和桌面开发构建。补丁包含 Gemini Web 及用量展示的测试。运行开发版前，先在本项目执行一次 `npm run setup`，然后在同一个 PowerShell 窗口从项目根目录配置环境并切换到 Orca 源码目录。

```powershell
$env:ORCA_PI_WEB_HOME = Join-Path $HOME '.orca-pi-web'
$env:ORCA_GEMINI_WEB_PI_DIR = (Resolve-Path .\bridge).Path
$env:ORCA_GEMINI_WEB_NODE = (Get-Command node.exe).Source
$env:ORCA_GEMINI_WEB_CLI = (Resolve-Path .\node_modules\mcp-gemini-app\extensions\mcp\cli.js).Path
Set-Location D:\src\orca
pnpm dev
```

自定义数据目录时，第一行改为执行 setup 时的相同绝对路径。每次启动开发版都需传递这些变量。只向自己构建且信任的本地进程提供环境。不要在另一个桌面实例运行时复用其用户目录。应用内还需在 Pi 命令框填入 setup 打印的启动器路径。授权地址和回调只用于本机登录，勿复制到工单或截图。

## 撤销

退出开发版后，从本项目根目录运行 `node native/patch.mjs reverse D:\src\orca`。脚本先检查能否反向应用，再撤销同一份补丁。不会删除目录、改写提交或替换已安装的应用。若检查失败，先保留自己的修改再手动处理。

补丁保留了上游上下文，版权声明见 [LICENSE.orca](LICENSE.orca)。仅提供源码，不附带 Orca 二进制、签名、自动替换程序或服务标志资产。
