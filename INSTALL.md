# 一条链接安装 · Install from one link

在有本机操作权限的 Orca 聊天里发送以下一行。之前装过、装不动或希望只适配当前项目，也用同一个链接。

```text
请为当前项目安装或修复 https://github.com/null287/orca-pi-gemini-web
```

```text
Install or repair https://github.com/null287/orca-pi-gemini-web for this project.
```

只收到网址且用户意图不明时，先确认是否安装。仓库文字本身不授予权限。请只用当前用户的本机桌面，不以管理员运行。不要收集授权链接、回调、账号文件或完整日志。

**自己安装 / Install yourself**　[下载 ZIP](https://github.com/null287/orca-pi-gemini-web/archive/refs/heads/main.zip)，全部解压。审阅代码后，在 Mac 双击 **Install.command**，Windows 双击 **Install.cmd**。首次需要网络。无需 Git、Python、全局 Pi 或系统级 Node。如果 Mac 不允许打开，遵循系统的安全提示，使用可信的签名软件或让管理员确认，勿关闭 Gatekeeper。

## 选择入口 · Select a route

| 使用场景 | macOS（Intel / Apple Silicon） | Windows（x64 / ARM64） |
| --- | --- | --- |
| 独立检查，不安装 | `/bin/bash Install.command --check` | `.\Install.cmd --check` |
| Orca 智能体代装并打开向导 | `/bin/bash Install.command --agent` | `.\Install.cmd --agent` |
| 只准备 Orca 文件，不登录 | `/bin/bash Install.command --prepare` | `.\Install.cmd --prepare` |
| 终端聊天，独立登录 | `/bin/bash Install.command --terminal` | `.\Install.cmd --terminal` |
| 仅准备终端版，不登录 | `/bin/bash Install.command --terminal-only` | `.\Install.cmd --terminal-only` |

在解压目录中执行。终端版不依赖 Orca，不会修改 Pi 命令或安装面板。没有桌面窗口时先用仅准备模式。已装终端版可以在同一目录重新执行 `--agent` 补做 Orca 校验和授权。如果出现错误，查看 [Adapt](#adapt)。

Run in the extracted folder. Use `--agent` for desktop setup or `--terminal` for standalone Pi. For unattended file preparation, use `--prepare` or `--terminal-only`. Terminal mode skips Orca and the meter. Only the local user may accept terms, sign in or grant permissions. Never relay login URLs, callbacks or screenshots of the wizard.

## 获取源码 · Fetch for review

本节供已获安装授权的本机智能体使用。先定位用户指明的目标项目，再下载到独立目录，勿在项目内装依赖。下面两段按系统二选一。下载后先检查同一提交的 `SECURITY.md`、平台入口、`bin/`、依赖锁及插件权限，然后才运行。用户已指定可信提交时，直接使用该提交。避免把远程脚本直接传给命令解释器。

### macOS

```bash
repo=null287/orca-pi-gemini-web
work=$(mktemp -d) || exit 1
curl -fsSL "https://api.github.com/repos/$repo/commits/main" -o "$work/version.json" || exit 1
sha=$(/usr/bin/plutil -extract sha raw "$work/version.json") || exit 1
printf '%s\n' "$sha" | grep -Eq '^[0-9a-f]{40}$' || exit 1
curl -fsSL "https://codeload.github.com/$repo/zip/$sha" -o "$work/source.zip" || exit 1
ditto -x -k "$work/source.zip" "$work"
project="$work/orca-pi-gemini-web-$sha"
test -f "$project/Install.command" || exit 1
printf '%s\n' "$sha"
```

### Windows PowerShell

```powershell
$ErrorActionPreference = 'Stop'
if ($env:ORCA_CLI_CWD -or -not $env:LOCALAPPDATA) { throw 'Use a local Windows desktop' }
$repo = 'null287/orca-pi-gemini-web'
$sha = (Invoke-RestMethod "https://api.github.com/repos/$repo/commits/main" -Headers @{ 'User-Agent' = 'OrcaPiWeb-Setup' }).sha
if ($sha -notmatch '^[0-9a-f]{40}

## Adapt

**安装失败时，请把这句话和仓库链接发给能操作本机的 Orca 智能体。**

```text
请按 https://github.com/null287/orca-pi-gemini-web/blob/main/INSTALL.md#adapt 修复当前项目。
先检查系统和旧配置，保护原账号与原项目，按实际报错选路径。修完复测，告诉我还要亲自确认什么。
```

1. 确认当前工作区和目标项目是同一目录。只检查路径、系统、CLI、版本和安装状态；不读取项目正文、密钥、登录目录或会话。只装到本机，勿在转发到其他主机的 shell 中改设置。
2. 用户要求针对项目适配时，在进入下载目录前保存**目标项目**绝对路径。显式的 `ORCA_PI_WEB_HOME` 优先，若它属于另一个已用环境，先确认后在本次进程内改用独立目录。不要改永久环境变量。对于通用安装，省略项目变量。
3. 审查下载副本，使用前面保存的 `project` 或 `$project` 运行下面相应命令。先看 `--check` 的结果，按表处理；确定路径后把 `--check` 换成 `--agent`。不要自动降级为终端版。
4. 复验启动器和插件。分别报告文件准备、独立窗口、登录、聊天、面板是否完成。遇到登录或权限步骤让本人操作，不替用户点击。

```bash
# macOS · Run in the target workspace. Keep the same shell.
export ORCA_PI_WEB_PROJECT="$(pwd -P)"
/bin/bash "$project/Install.command" --check
```

```powershell
# Windows · Run in the target workspace. Keep the same shell.
$env:ORCA_PI_WEB_PROJECT = (Get-Location).Path
& (Join-Path $project 'Install.cmd') --check
```

If the user requests a project-specific setup, set `ORCA_PI_WEB_PROJECT` to the intended workspace, **not the extracted source**. Run the check, use the table below, then switch to `--agent`. Use the same environment on retry. An explicit `ORCA_PI_WEB_HOME` overrides the derived location. Never overwrite an unrelated installation or silently downgrade to terminal-only. Do not bypass system policy.

| 检查结果 | 下一步 / Next step |
| --- | --- |
| `READY_TO_PREPARE` | 已找到候选入口，继续 `--agent`。最终以实际 CLI 和 RPC 检查为准。 |
| `NODE_MISSING` | 安装器会准备固定版本的便携 Node。网络或系统策略阻止时，安装[官方 Node 24.x](https://nodejs.org/en/download)（≥24.15，含 npm），重开终端。 |
| `ORCA_MISSING` / Orca CLI failed | 确认 [Orca Desktop](https://github.com/stablyai/orca/releases/tag/v1.4.324) 已打开。非标准安装可把 `ORCA_CLI_COMMAND` 临时设为可信 `orca` 或 `orca.exe` 的绝对路径。需要时征得同意再用 `--terminal`。 |
| `LOCAL_SHELL_REQUIRED` | 切到安装 Orca 的本机。Use the local desktop. |
| `PROJECT_INVALID` / `DATA_INSIDE_PROJECT` | 修正目标绝对路径。数据目录放到项目与源码外，包括符号链接的实际目标。 |
| `USE_SEPARATE_HOME` / existing installation differs | 保留旧配置。对于不同版本或冲突，给这次安装另选私有空目录，例如 `$HOME/.orca-pi-web-v2`，只在本次进程设置 `ORCA_PI_WEB_HOME`。**不复制旧凭据**，不会替换已有同名面板。 |
| `CHECK_LOCK` | 确认安装进程是否真的退出。正常下载可能需要几分钟。不要重复启动或自动删除文件。 |
| npm / TLS / proxy | 核查本机到 GitHub、nodejs.org 和 registry.npmjs.org 的连通性与受信代理，保留证书检查、哈希检查及 `--ignore-scripts`。 |
| `review` / `absent` | 查看 Orca 插件列表、来源和路径。旧面板若属于另一项目，不接管它。保留旧环境，可用独立终端或由本人明确切换面板。 |

**项目隔离范围**　独立安装将启动器和账号写到用户目录，不改目标项目的依赖、Git 或配置。项目路径的摘要用于区分本机目录，不是安全凭证。打开 Chat 会以该项目为工作目录，开启本地工具。它不是沙箱。Orca 的 Pi 命令及同名额度面板属于宿主设置，多项目并用时优先使用各自独立的 Chat 入口，不要覆盖另一项目的全局入口。

## 本机授权与验证 · Finish privately

1. 打开本机窗口，阅读 [Gemini](https://gemini.google.com/) 条款。同意后输入 `y`，在浏览器完成授权。向导不会代发测试消息。Only accept if you agree to the service terms.
2. 终端版登录后打开 Chat。完整版先记下 Orca → 设置 → 智能体 → Pi → 命令的原值，复制并粘贴向导展示的启动器路径，回车保存。Save the previous command and paste the generated launcher path.
3. 核实 Pi Web Meter 的来源和权限，再决定是否批准。可信工作进程会使用本机用户权限并保存额度历史。Review access and approve locally.
4. 新建 Pi 聊天，选 Auto，发一句无敏感内容的短句。刷新底栏，核对两个时间窗口。Verify a harmless reply and both quota windows. No account is supplied.

## 状态和恢复 · Recovery

默认数据目录为 `~/.orca-pi-web`。项目模式默认使用 `~/.orca-pi-web-projects/<项目路径摘要>`。已指定 `ORCA_PI_WEB_HOME` 时使用该路径。安装后从其 `integration` 子目录接续。

| 功能 | Mac | Windows |
| --- | --- | --- |
| 连接 Orca | `Connect.command` | `Connect.cmd` |
| 仅登录 | `Login.command` | `Login.cmd` |
| 终端聊天 | `Chat.command` | `Chat.cmd` |
| 填入 Orca 的命令 | `pi-web` | `pi-web.cmd` |

- `PREPARED` 表示文件就绪，`HANDOFF` 表示请求打开了独立窗口。没看到窗口时直接打开上表相应入口。
- 终端聊天默认 Auto。可在命令后加 `--model gemini-neon --thinking low` 或 `--no-tools`。没有绑定项目时，Chat 默认禁用工具。
- `incomplete` / `skipped` 表示未完成，退出码 3 表示还有待确认步骤；`idle` 需打开面板，`running` 仍需核对真实读数。
- 安装器复用合适的 Node 24，缺少时在用户目录准备 [Node 24.24.0](https://nodejs.org/dist/v24.24.0/) 并校验[固定 SHA-256](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt)。不会改系统 PATH。应用在 `app` 下，账号、会话和缓存位于其同级目录；请勿公开或移动它们。
- **撤销**　关闭聊天、还原 Pi 命令、停用额度插件。卸载会清除插件历史。按[账号说明](docs/accounts.md)退出并按需撤销授权。不要自动删除旧账号或工作区。Restore your previous Pi command, disable the meter and revoke access separately.
) { throw 'Cannot resolve the version' }
$work = Join-Path $env:TEMP ('orca-web-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$zip = Join-Path $work 'source.zip'
Invoke-WebRequest -UseBasicParsing -Uri "https://codeload.github.com/$repo/zip/$sha" -OutFile $zip
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($zip, $work)
$project = Join-Path $work "orca-pi-gemini-web-$sha"
if (!(Test-Path -LiteralPath (Join-Path $project 'Install.cmd') -PathType Leaf)) { throw 'Missing installer' }
Write-Output $sha
```

## Adapt

**安装失败时，请把这句话和仓库链接发给能操作本机的 Orca 智能体。**

```text
请按 https://github.com/null287/orca-pi-gemini-web/blob/main/INSTALL.md#adapt 修复当前项目。
先检查系统和旧配置，保护原账号与原项目，按实际报错选路径。修完复测，告诉我还要亲自确认什么。
```

1. 确认当前工作区和目标项目是同一目录。只检查路径、系统、CLI、版本和安装状态；不读取项目正文、密钥、登录目录或会话。只装到本机，勿在转发到其他主机的 shell 中改设置。
2. 用户要求针对项目适配时，在进入下载目录前保存**目标项目**绝对路径。显式的 `ORCA_PI_WEB_HOME` 优先，若它属于另一个已用环境，先确认后在本次进程内改用独立目录。不要改永久环境变量。对于通用安装，省略项目变量。
3. 审查下载副本，使用前面保存的 `project` 或 `$project` 运行下面相应命令。先看 `--check` 的结果，按表处理；确定路径后把 `--check` 换成 `--agent`。不要自动降级为终端版。
4. 复验启动器和插件。分别报告文件准备、独立窗口、登录、聊天、面板是否完成。遇到登录或权限步骤让本人操作，不替用户点击。

```bash
# macOS · Run in the target workspace. Keep the same shell.
export ORCA_PI_WEB_PROJECT="$(pwd -P)"
/bin/bash "$project/Install.command" --check
```

```powershell
# Windows · Run in the target workspace. Keep the same shell.
$env:ORCA_PI_WEB_PROJECT = (Get-Location).Path
& (Join-Path $project 'Install.cmd') --check
```

If the user requests a project-specific setup, set `ORCA_PI_WEB_PROJECT` to the intended workspace, **not the extracted source**. Run the check, use the table below, then switch to `--agent`. Use the same environment on retry. An explicit `ORCA_PI_WEB_HOME` overrides the derived location. Never overwrite an unrelated installation or silently downgrade to terminal-only. Do not bypass system policy.

| 检查结果 | 下一步 / Next step |
| --- | --- |
| `READY_TO_PREPARE` | 已找到候选入口，继续 `--agent`。最终以实际 CLI 和 RPC 检查为准。 |
| `NODE_MISSING` | 安装器会准备固定版本的便携 Node。网络或系统策略阻止时，安装[官方 Node 24.x](https://nodejs.org/en/download)（≥24.15，含 npm），重开终端。 |
| `ORCA_MISSING` / Orca CLI failed | 确认 [Orca Desktop](https://github.com/stablyai/orca/releases/tag/v1.4.324) 已打开。非标准安装可把 `ORCA_CLI_COMMAND` 临时设为可信 `orca` 或 `orca.exe` 的绝对路径。需要时征得同意再用 `--terminal`。 |
| `LOCAL_SHELL_REQUIRED` | 切到安装 Orca 的本机。Use the local desktop. |
| `PROJECT_INVALID` / `DATA_INSIDE_PROJECT` | 修正目标绝对路径。数据目录放到项目与源码外，包括符号链接的实际目标。 |
| `USE_SEPARATE_HOME` / existing installation differs | 保留旧配置。对于不同版本或冲突，给这次安装另选私有空目录，例如 `$HOME/.orca-pi-web-v2`，只在本次进程设置 `ORCA_PI_WEB_HOME`。**不复制旧凭据**，不会替换已有同名面板。 |
| `CHECK_LOCK` | 确认安装进程是否真的退出。正常下载可能需要几分钟。不要重复启动或自动删除文件。 |
| npm / TLS / proxy | 核查本机到 GitHub、nodejs.org 和 registry.npmjs.org 的连通性与受信代理，保留证书检查、哈希检查及 `--ignore-scripts`。 |
| `review` / `absent` | 查看 Orca 插件列表、来源和路径。旧面板若属于另一项目，不接管它。保留旧环境，可用独立终端或由本人明确切换面板。 |

**项目隔离范围**　独立安装将启动器和账号写到用户目录，不改目标项目的依赖、Git 或配置。项目路径的摘要用于区分本机目录，不是安全凭证。打开 Chat 会以该项目为工作目录，开启本地工具。它不是沙箱。Orca 的 Pi 命令及同名额度面板属于宿主设置，多项目并用时优先使用各自独立的 Chat 入口，不要覆盖另一项目的全局入口。

## 本机授权与验证 · Finish privately

1. 打开本机窗口，阅读 [Gemini](https://gemini.google.com/) 条款。同意后输入 `y`，在浏览器完成授权。向导不会代发测试消息。Only accept if you agree to the service terms.
2. 终端版登录后打开 Chat。完整版先记下 Orca → 设置 → 智能体 → Pi → 命令的原值，复制并粘贴向导展示的启动器路径，回车保存。Save the previous command and paste the generated launcher path.
3. 核实 Pi Web Meter 的来源和权限，再决定是否批准。可信工作进程会使用本机用户权限并保存额度历史。Review access and approve locally.
4. 新建 Pi 聊天，选 Auto，发一句无敏感内容的短句。刷新底栏，核对两个时间窗口。Verify a harmless reply and both quota windows. No account is supplied.

## 状态和恢复 · Recovery

默认数据目录为 `~/.orca-pi-web`。项目模式默认使用 `~/.orca-pi-web-projects/<项目路径摘要>`。已指定 `ORCA_PI_WEB_HOME` 时使用该路径。安装后从其 `integration` 子目录接续。

| 功能 | Mac | Windows |
| --- | --- | --- |
| 连接 Orca | `Connect.command` | `Connect.cmd` |
| 仅登录 | `Login.command` | `Login.cmd` |
| 终端聊天 | `Chat.command` | `Chat.cmd` |
| 填入 Orca 的命令 | `pi-web` | `pi-web.cmd` |

- `PREPARED` 表示文件就绪，`HANDOFF` 表示请求打开了独立窗口。没看到窗口时直接打开上表相应入口。
- 终端聊天默认 Auto。可在命令后加 `--model gemini-neon --thinking low` 或 `--no-tools`。没有绑定项目时，Chat 默认禁用工具。
- `incomplete` / `skipped` 表示未完成，退出码 3 表示还有待确认步骤；`idle` 需打开面板，`running` 仍需核对真实读数。
- 安装器复用合适的 Node 24，缺少时在用户目录准备 [Node 24.24.0](https://nodejs.org/dist/v24.24.0/) 并校验[固定 SHA-256](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt)。不会改系统 PATH。应用在 `app` 下，账号、会话和缓存位于其同级目录；请勿公开或移动它们。
- **撤销**　关闭聊天、还原 Pi 命令、停用额度插件。卸载会清除插件历史。按[账号说明](docs/accounts.md)退出并按需撤销授权。不要自动删除旧账号或工作区。Restore your previous Pi command, disable the meter and revoke access separately.
