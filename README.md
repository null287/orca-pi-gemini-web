# Orca Pi Gemini Web

在 Orca 的 Pi 聊天里使用 Gemini 网页端账号，同时在桌面状态栏查看五小时和每周剩余额度。登录、对话和面板共用一份本地账号配置。

**Windows 优先 · Node.js 24.15+ · Orca 1.4.324 · MIT**

```text
Orca 聊天  →  Pi RPC  →  Gemini Web 提供方  →  mcp-gemini-app
                               ↕                     ↕
Orca 状态栏与面板  ←  本机额度缓存与账号选择       网页端服务
```

- 支持 Neon、Helium 和 Auto。前两种模型提供标准和高档，实际可用性取决于账号和服务端。
- 额度条有进度条、紧凑和完整三种样式。打开面板可以切换已登录账号、刷新读数、查看重置时间与近期记录。
- 一个账号即可使用。可选配置最多六个账号槽。**如果不希望消息跨账号发送，只登录一个账号。** 不要混用工作与个人账号。
- 使用独立桌面插件时不用替换 Orca。需要「所有智能体」原生菜单的开发者另见[原生菜单补丁](native/README.md)。

这是非官方集成，通过 [mcp-gemini-app](https://github.com/ShawTim/gemini-app2api) 使用网页端授权，不要求填写开发者 API Key。服务的登录规则、额度和模型可用性可能变化。请先确认你有权使用相应账号和服务。项目不提供账号或额外额度。

## 从空目录开始

先安装支持 Pi 聊天和插件的 Orca 桌面版，确认终端里能运行 `orca --version`。使用 Node.js 24.15 或更新的 24.x 版本和 npm。用 PowerShell 进入解压后含 package.json 的目录，保留这个目录供日常使用。

### 1. 准备独立环境

```powershell
node --version
orca --version
npm.cmd ci --ignore-scripts
npm.cmd run setup
npm.cmd run doctor
```

安装依赖只在当前项目生效，无需全局安装 Pi。setup 生成启动器和插件部署副本，打印本机用的路径和命令。它不会更改 Orca 设置、登录账号或自动批准插件。doctor 只查本机文件。

### 2. 登录第一个账号

先在浏览器中阅读适用的 Gemini 服务条款。下方命令中的 --accept-terms 授权连接器在登录时向 Google 提交接受条款的确认。只在你同意时运行。按终端提示打开授权页，仅在自己的电脑上完成回调。

```powershell
npm.cmd run accounts -- login 1 --accept-terms
npm.cmd run accounts -- quota 1
```

确认读数属于预期的账号槽。切勿把授权链接或完整终端输出发给他人。可以先运行 `npm.cmd run accounts -- status` 检查本地状态。更多操作见[账号管理](docs/accounts.md)。

### 3. 在 Orca 连接 Pi

1. 记下「设置 → 智能体 → Pi → 命令」的原值。修改这个字段会影响后续通过此入口启动的 Pi 会话。
2. 填入 setup 打印的 **pi-web.cmd 绝对路径**。保留默认数据目录时，路径位于用户主目录的 `.orca-pi-web\integration`。
3. 在空白测试工作区新开一个 Pi 聊天。用 `gemini-web/gemini-auto` 开始，或按账号能力选 `gemini-web/gemini-neon` 和 `gemini-web/gemini-helium`。使用无敏感内容的短句确认回包。

Pi 可以在当前用户权限下运行工具，工具结果和上下文可能发往网页服务。在启用前请阅读[数据边界](SECURITY.md)。这个启动器用于 Orca 的 RPC 模式，不接管系统的 pi 命令。

### 4. 装上额度条

按 setup 打印的两条命令，先 `orca plugin check`，再 `orca plugin install`。使用默认数据目录时可以直接运行以下命令。

```powershell
$plugin = Join-Path $HOME '.orca-pi-web\integration\pi-web-meter'
orca plugin check "$plugin"
orca plugin install "$plugin" --environment local
```

Orca 会要求审核本机可信工作进程的权限。确认代码、路径与授权范围后，按本机生成的指纹命令批准。不要复制其他人提供的指纹。启用后点击状态栏的 Gemini Web，确认面板、账号和两个时间窗口。插件使用说明见[额度面板](docs/panel.md)。

## 配置和排错

| 遇到的情况 | 建议处理 |
| --- | --- |
| 模型列表为空 | 检查 Pi 命令是否指向新生成的文件。新开 Pi 聊天，确认 Node 版本和 doctor 结果。 |
| 登录成功但指定模型不可用 | 查看账号权限与 Gemini 历史设置，先试 Auto。不要分享登录输出。 |
| 面板提示路径未配置 | 应安装 setup 在数据目录生成的副本。检查插件设置里的 Node、项目和数据目录三个绝对路径。 |
| Pi 能用，额度没有更新 | 先核对两个入口是否使用同一个数据目录，手动刷新并检查读数时间。缓存不代表实时余额。 |
| 移动项目或升级 Node | 重新安装锁定依赖并运行 setup，在 Orca 重新指向启动器并更新插件副本和设置。 |
| 需要代理 | 在启动 Orca 和命令行之前配置自己的网络环境。本项目没有预置代理地址。 |

默认数据目录为 `~/.orca-pi-web`。若要改位置，在运行任何命令之前将 `ORCA_PI_WEB_HOME` 设为仓库外、仅本人可访问的绝对路径。每次从终端管理账号都要使用同一路径。生成的启动器和额度插件会记住该路径。

## 退出与撤销

关闭相关 Pi 聊天，将 Pi 命令恢复为原值。在 Orca 的插件管理中停用 Pi Web Meter。确认不需要面板历史后再卸载。逐个退出账号，必要时在账号服务端撤销授权。保留需要的会话后再自行清理本地数据。删除源码目录不会注销账号。

## 开发

- [提供方和传输](docs/provider.md) · [隐私与报告](SECURITY.md) · [依赖与署名](NOTICE.md)
- `npm.cmd test` 运行离线回归，包含真实 Pi RPC 的模型发现。测试不需要登录。独立面板使用 Orca 自带的检查工具。
- `npm.cmd run pack` 使用 Python 3.11+ 按清单生成源码 ZIP 和校验文件。不要直接压缩开发目录或部署副本。
- 开源许可见 [MIT](LICENSE)。本项目不包含个人指令、现有账号、桌面应用安装包、自动替换应用的维护器或第三方服务授权。
