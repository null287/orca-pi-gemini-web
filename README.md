<div align="center">

<img src="docs/assets/cover.svg" width="100%" alt="Orca 像素虎鲸、Pi 和 Gemini 标志。用 Gemini 网页账号在 Orca 里聊天、查额度。读数为示例。">

# Orca Pi Gemini Web

**在 Orca 里用 Gemini 网页账号聊天，状态栏显示五小时和每周剩余额度。**<br>Chat with Gemini Web in Orca and see your 5‑hour and weekly quota in the status bar.

**简体中文** · [English](README.en.md)

[![Orca 1.4.329](https://img.shields.io/badge/Orca-1.4.329-4358a8)](https://github.com/stablyai/orca/releases/tag/v1.4.329) [![Node.js 24.15+](https://img.shields.io/badge/Node.js-24.15%2B-15846f)](https://nodejs.org/en/download) [![MIT](https://img.shields.io/badge/License-MIT-2468ac)](LICENSE)

[下载](https://github.com/null287/orca-pi-gemini-web/archive/refs/heads/main.zip) · [让 Orca 帮你装](#让-orca-帮你装) · [手动安装](#手动安装) · [排错](#常见问题)

</div>

> **Mac 和 Windows 一键安装**　把链接发给 Orca，说明「帮我装到当前项目」。[安装指南](INSTALL.md) · [遇到问题时按项目适配](INSTALL.md#adapt)
>
> [下载 ZIP](https://github.com/null287/orca-pi-gemini-web/archive/refs/heads/main.zip) 后全部解压。Mac 双击 **Install.command**，Windows 双击 **Install.cmd**。

## 装好后能做什么

在 Orca 新建 **Pi** 聊天，选择 **Gemini Auto、Neon 或 Helium**。用自己的 Gemini 网页账号登录，无需填写开发者 API Key。一个账号就能用，Pi 1.11.0 会随项目安装。

点击底栏的 **Gemini Web**，就能查看五小时和每周余量、重置时间与近期记录。想换账号，可以选「切到此号」或「自动选号」。

![额度面板操作示意图，展示五小时剩余 80%、周剩余 60%、两个可用槽位](docs/assets/meter.svg)

*界面示意，使用虚构数据。图中的 2/4 表示显示了 4 个槽位，其中 2 个可用。最多支持 6 个槽位。* [查看面板用法](docs/panel.md)

> [!IMPORTANT]
> 这是基于 [mcp-gemini-app](https://github.com/ShawTim/gemini-app2api) 的非官方集成。Pi 能运行本机工具，对话、图片和工具结果可能发往网页服务。多账号切换时，完整上下文可能重发给另一个账号。第一次请在空白工作区只登录一个账号。详见[数据边界](SECURITY.md)。

## 让 Orca 帮你装

在 Mac 或 Windows 打开 Orca，把下面一行发给能操作本机的智能体。已经在聊安装时，直接发仓库链接即可。

```text
请为当前项目安装 https://github.com/null287/orca-pi-gemini-web ，遇到兼容问题请按安装指南适配。
```

**给执行安装的智能体**　收到安装请求后，按 [INSTALL.md](INSTALL.md) 核对源码，确认目标项目并设置 `ORCA_PI_WEB_PROJECT`。先运行 `--check`，再用对应系统的 `--agent` 打开独立窗口。仅收到网址且意图不明时，先确认是否安装。不要代替用户同意条款、批准权限或在聊天中展示本机登录信息。

**只想在终端聊天？** 无需安装 Orca。在解压目录运行下表中的终端安装命令，登录后用 Chat 启动器。没有绑定项目时，终端聊天默认关闭本机工具。

| 使用方式 | Mac · Intel / Apple Silicon | Windows · x64 / ARM64 |
| --- | --- | --- |
| 终端安装 | `/bin/bash Install.command --terminal` | `.\Install.cmd --terminal` |
| 以后打开 | `Chat.command` | `Chat.cmd` |
| 检查环境 | `/bin/bash Install.command --check` | `.\Install.cmd --check` |

首次需要网络。请先确认信任项目代码。

安装器自动准备独立目录、Node.js、Pi 和额度插件，完成离线检查。无需 Git、Python 或全局 Pi，不会替换 Orca。接下来只在本机确认这三件事。

| 本机向导 | 你要做什么 |
| --- | --- |
| ① 登录 | 阅读 Gemini 条款，同意后输入 `y`，在浏览器完成授权。 |
| ② 接入 Pi | 记下原命令。让向导复制新路径，到 **设置 → 智能体 → Pi → 命令** 粘贴，回车保存。 |
| ③ 额度面板 | 核对 Pi Web Meter 的本机权限，确认信任后批准。可以跳过。 |

新建 Pi 聊天，选 **Gemini Auto**，发送无敏感内容的短句确认回包。点击底栏 **Gemini Web → 立即刷新** 查看两个额度窗口。

看到 `PREPARED` 仅说明本地准备完成。窗口没打开、要继续上次配置或想撤销？见[状态和恢复](INSTALL.md#状态和恢复--recovery)。以下手动步骤是备用路线，已用向导的用户不用重复执行。

## 手动安装

Mac 可在解压目录运行 `/bin/bash Install.command`，详见[终端安装和故障处理](INSTALL.md#adapt)。以下手动步骤以 **Windows PowerShell、Orca 1.4.324 和 Node.js 24.x** 为例。普通安装不需要 Git、Python 或修改 Orca 源码。

### 1. 下载并打开项目

1. 准备好 [Orca 桌面版](https://github.com/stablyai/orca/releases/tag/v1.4.324) 和 [Node.js](https://nodejs.org/en/download)（选择 24.x，至少 24.15.0，含 npm）。打开一次 Orca。
2. [下载项目 ZIP](https://github.com/null287/orca-pi-gemini-web/archive/refs/heads/main.zip)，右键选 **全部解压**。放在以后不会移动的目录。启动器和面板会持续使用这里的文件。
3. 打开解压后的文件夹，直到能看到 **`package.json`** 和 **`bin`**。点文件资源管理器地址栏，输入 `powershell` 后回车。

在弹出的窗口依次执行。任一行报错，先看[常见问题](#常见问题)。

```powershell
node --version
npm.cmd --version
orca --version
Test-Path .\package.json
```

前三行应显示版本，最后一行应显示 `True`。接下来都用这个窗口。

### 2. 生成启动器和面板

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run setup
npm.cmd run doctor
```

看到检查项全为 `OK`，表示本地文件就绪。**保留 setup 打印的 `pi-web.cmd` 路径和两条插件命令**，第 4、5 步会用到。此时还没有登录，也没有更改 Orca 设置。

<details>
<summary>需要把账号和会话存在别处？在第 2 步之前配置</summary>

默认数据目录为 `$HOME\.orca-pi-web`。如需更换，请在任何项目命令前将 `ORCA_PI_WEB_HOME` 指向仓库外、仅本人可访问的绝对路径。新开终端管理账号时也要设置同一个值。请勿分享数据目录或生成的插件副本。

</details>

### 3. 用浏览器登录

先在 [Gemini 网页端](https://gemini.google.com/) 阅读适用条款。以下命令里的 `--accept-terms` 会授权连接器在登录时向 Google 提交接受确认。**只有同意后才运行。**

```powershell
npm.cmd run accounts -- login 1 --accept-terms
```

在本机浏览器打开终端给出的链接，选账号并完成授权。回到终端，确认出现 **槽位 #1 已登录**。不要把授权链接或回调地址发给别人。然后查一次额度。

```powershell
npm.cmd run accounts -- quota 1
```

查看 `current` 和 `weekly` 中的 `remaining`。暂时没有读数时，先确认登录状态，稍后再刷新。

### 4. 把启动器填进 Orca

![左侧复制 setup 输出的完整启动器路径，右侧粘贴到 Orca 的 Pi 命令栏，再选 Gemini Auto](docs/assets/launcher.svg)

1. 在 Orca 打开 **设置 → 智能体 → Pi → 命令**。先记下原值，方便恢复。
2. 粘贴第 2 步输出的完整路径，末尾是 `pi-web.cmd`。图中的省略号仅作示意。不要填项目目录或 `npm.cmd run setup`。
3. 在空白工作区**新建 Pi 聊天**，手动选 `gemini-web/gemini-auto`。发一句「请只回复 OK」，收到回复就说明聊天已接通。原来打开的会话不会自动切换。

### 5. 装上额度条

用第 2 步打印的两条命令。默认数据目录下也可以逐行运行下面的命令。**请用生成的 `pi-web-meter` 目录**，源码里的 `quota-plugin` 还没有填入本机路径。

插件以你的系统用户权限运行，`check` 也会在本机执行代码。请先审阅[插件代码](quota-plugin/src)和[权限说明](docs/panel.md)。

```powershell
$plugin = Join-Path $HOME '.orca-pi-web\integration\pi-web-meter'
orca plugin check "$plugin"
orca plugin install "$plugin" --environment local
```

首次看到 `approval_required`（退出码 3），说明 Orca 正在等待批准。核对来源、路径和权限，确认信任后，按**本机提示**重新执行带 `--approve` 的命令，保留 `--environment local`。不要使用别人的指纹。

启用插件后，点击工作区底栏的 **Gemini Web → 立即刷新**。看到当前槽位和两个额度窗口，安装就完成了。需要「所有智能体」里的原生菜单？那是[可选的源码补丁](native/README.md)，普通安装可以跳过。

更新 Orca 时建议保留独立面板。可选原生补丁支持 1.4.324、1.4.327 和 1.4.329，脚本按提交自动选择。

## 常见问题

**中断后怎么继续？** 在原项目打开原会话，发送“继续”。如果 Pi 仍保留上一条问题，桥接器会带上问题并略过失败的回答。缺少工具结果时，先核对实际状态，再决定是否重做。

**哪些内容会发出去？** Gemini Web 需要联网。桥接器识别到“禁止外发”等明确限制时会在选账号前停止。请勿用这项文字识别保护秘密，敏感材料应留在离线环境。详见[数据边界](SECURITY.md)。

已有安装遇到版本冲突时，请按[安装指南](INSTALL.md#adapt)使用独立数据目录，保留原环境，不要复制凭据。

| 现象 | 先做什么 |
| --- | --- |
| 找不到 `node`、`npm.cmd` 或 `orca` | 安装后重新打开 PowerShell。用 `Get-Command node,npm.cmd,orca` 定位缺少的入口。 |
| 找不到 package.json | 回到解压目录，再打开一层，直到 `Test-Path .\package.json` 返回 `True`。 |
| 显示 `unsupported` 或找不到模型 | 启动器默认选 Neon。Free、Basic 账号先在新聊天里选 Auto。指定模型还受账号权限和历史设置影响。 |
| 授权页关了，无法确认是否登录 | 执行 `npm.cmd run accounts -- status`。取消授权也可能正常退出，不要只看退出码。 |
| 底栏没有出现 | 执行 `orca plugin list --environment local` 检查 Pi Web Meter 是否启用。也可从右侧栏打开面板。 |
| 显示缓存或提示填写路径 | 核对安装的是生成副本。项目移动或 Node 升级后，重跑 setup，更新 Pi 命令和插件的三个路径。 |
| 聊天正常，额度暂时缺失 | 点击「立即刷新」并核对更新时间。缓存和真实余量可能不同。若使用代理，确认 Orca 和终端网络环境一致。 |

## 工作原理

```mermaid
flowchart LR
    A[Orca 聊天] --> B[Pi 扩展]
    B --> C[本机账号池]
    D[额度面板] --> C
    C --> E[mcp-gemini-app]
    E --> F[Gemini 网页服务]
    C --> G[本机额度缓存]
    G --> D
```

[账号与轮换](docs/accounts.md) · [面板与历史](docs/panel.md) · [模型与传输](docs/provider.md) · [原生菜单](native/README.md)

## 如何恢复

关闭相关 Pi 聊天，把 **Pi → 命令** 恢复成原值，在插件管理中停用 Pi Web Meter。卸载会清除插件保存的历史，确认不再需要后再操作。

需要退出第一个账号时，在项目目录运行 `npm.cmd run accounts -- logout 1 --force`。其他槽位按[账号说明](docs/accounts.md)逐一退出。删除源码不会注销账号，本地退出也不会删除云端历史。必要时在服务端撤销授权。

<details>
<summary>开发、离线检查与打包</summary>

`npm.cmd test` 运行离线回归，包含真实 Pi RPC 的模型发现。使用 `orca plugin check quota-plugin` 和 `orca plugin test quota-plugin` 检查源码面板，无需登录。打包使用 Python 3.11+，执行 `npm.cmd run pack` 生成源码 ZIP 和校验文件。

</details>

[MIT 许可](LICENSE) · [上游与署名](NOTICE.md) · [隐私与报告](SECURITY.md)
