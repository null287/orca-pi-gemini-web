# 账号与额度

在项目根目录执行命令。请用自己的专用账号。**完成登录会同时接受 Gemini 服务条款。** 使用明确指定的模型时，服务可能把对话、代码和工具结果保存在该账号的历史记录中。启用多个账号前，确认它们都可以接收同一份上下文。自动切换到另一个账号后，下一次请求可能会重发完整对话。

## 首次登录

```sh
node bridge/accounts.mjs login 1 --accept-terms
node bridge/accounts.mjs status
node bridge/accounts.mjs quota 1
```

请先阅读并确认同意 Gemini 服务条款后再传入 `--accept-terms`。省略该参数会在打开授权前退出。首次确认后会创建独立的账号目录。在本机浏览器中打开终端显示的 Google 授权链接，完成授权后返回终端。按 Ctrl+C 可以取消。不要把授权链接、回调地址或凭据发给别人。登录成功后会尝试读取本槽额度，额度服务暂时不可用时仍保留登录。

槽位 1 是本项目的第一个账号。程序不会导入其他工具的默认登录，也不沿用外部的 `GEMINI_MCP_AUTH_PATH` 或 `GEMINI_MCP_HOME`。已有登录时禁止覆盖槽位 1。更换它需要先执行 `node bridge/accounts.mjs logout 1 --force`。退出只移除对应的本地登录，云端历史记录仍保留。

如果授权结束后显示 `TERMS_NOT_RECORDED`，说明连接器没有保存本地条款确认回执。该槽位不会参与请求或额度刷新。请退出该槽后再登录。

## 手动选择与自动切换

以下命令的槽位范围是 1 到 6。面板初始显示四槽，使用第 5 或第 6 槽时显示六槽。

| 命令 | 作用 |
| --- | --- |
| `node bridge/accounts.mjs login 2 --accept-terms` | 添加或替换第 2 槽。尽量避免同一账号重复登录多个槽位 |
| `node bridge/accounts.mjs status` | 只读本地状态。默认按 Neon 判断模型权限，Free 和 Basic 仍可用于 Auto |
| `node bridge/accounts.mjs quota` | 主动刷新所有已登录且已接受条款的可识别账号。末尾加槽号只请求该槽 |
| `node bridge/accounts.mjs use 2` | 优先使用第 2 槽。可解除本地冷却，真实的零余额仍然有效 |
| `node bridge/accounts.mjs use auto` | 取消当前偏好，按可用性与当前窗口余额重选 |
| `node bridge/accounts.mjs logout 2` | 退出第 2 槽并清除该槽缓存 |

手选只改变优先顺序。默认优先沿用当前可用槽，当前窗口剩余不高于 5% 或周额度不高于 2% 时会优先选其他余量充足的槽。环境变量 `ORCA_PI_SWITCH_THRESHOLD` 可将当前窗口阈值设为 0 到 100 的百分数。有效的新读数优先于标记过期的读数。所有可用账号都低于阈值时，仍可选有余量的槽。若要限制上下文只交给一个账号，请在此数据目录只登录一个账号。

## 数据位置与故障处理

数据根目录由 `lib/paths.mjs` 定义。默认在用户主目录下的 `.orca-pi-web`，可用绝对路径 `ORCA_PI_WEB_HOME` 指向专用目录。终端和面板须指向同一目录。请勿选择共享、同步或版本控制目录。

- `auth/auth.json` 对应槽位 1，`auth/pool/slot-N.json` 对应 2 到 6。这里保存敏感凭据，不要复制进项目、提交或公开。
- `runtime/pool.json` 保存活动槽位、账号指纹、套餐、额度、重置时间和冷却状态。指纹由规范化邮箱计算，只用于区分账号，仍应按私密数据处理。更换账号后不会沿用旧账号的额度。无法核实邮箱时会标为不可用，请重新登录。
- 正常读数缓存五分钟。刷新失败时保留旧值并标记缓存，通常 30 秒后可再试。重置时间缺失的零余额会在 15 分钟后重新检查。模型或速率错误触发的本地冷却也是 15 分钟。
- 如果启动失败，检查目录权限、链接重定向和端口占用。发现账号或缓存文件为符号链接、多重硬链接时，桥接层拒绝使用。不要通过删除凭据来排查额度异常。

## 面板接口

`node bridge/quota.mjs --collect [--force]` 输出一份 JSON 快照，也兼容在 `--collect` 后传入本项目连接器 CLI 的绝对路径。可选原生菜单先征求用户对服务条款的明确同意，确认后再用 `node bridge/accounts.mjs login-flow 2 --accept-terms` 启动逐行 JSON 登录协议。如果未传同意参数，收到 `failed` 事件及 `TERMS_REQUIRED` 错误码。收到 `ready` 后可等待本地浏览器回调，或经标准输入发送一行 `{"command":"callback","url":"完整回调地址"}`。收到 `callback-error` 可更正后再试。发送 `{"command":"cancel"}` 或关闭输入可取消。最终事件为 `completed`、`cancelled`、`expired` 或 `failed`。请勿记录协议内容。
