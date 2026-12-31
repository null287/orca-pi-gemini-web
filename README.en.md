<div align="center">

<img src="docs/assets/cover.svg" width="100%" alt="Orca, Pi and Gemini logos. Chat with Gemini Web in Orca and track your quota. Example readings.">

# Orca Pi Gemini Web

**Chat with Gemini Web in Orca and see your 5‑hour and weekly quota in the status bar.**<br>在 Orca 里用 Gemini 网页账号聊天，状态栏显示五小时和每周剩余额度。

[简体中文](README.md) · **English**

[![Orca 1.4.329](https://img.shields.io/badge/Orca-1.4.329-4358a8)](https://github.com/stablyai/orca/releases/tag/v1.4.329) [![Node.js 24.15+](https://img.shields.io/badge/Node.js-24.15%2B-15846f)](https://nodejs.org/en/download) [![MIT](https://img.shields.io/badge/License-MIT-2468ac)](LICENSE)

[ZIP](https://github.com/null287/orca-pi-gemini-web/archive/refs/heads/main.zip) · [Guided setup](#guided-setup) · [Manual setup](#manual-setup) · [Help](#troubleshooting)

</div>

> **Mac & Windows** · Ask Orca to install this link for your project. Or extract the ZIP and open **Install.command** on Mac or **Install.cmd** on Windows. [Installer guide](INSTALL.md) · [Adapt to this workspace](INSTALL.md#adapt)

Choose **Pi** in Orca and start with **Gemini Auto**. Neon and Helium are available on eligible accounts. Pi 1.11.0 installs locally with this project. You need one Gemini web account and no developer API key.

![Illustration of a quota panel with 80% left in the five-hour window, 60% for the week and 2 of 4 slots available](docs/assets/meter.svg)

*Illustration with synthetic data. Click Gemini Web in the status bar for reset times and recent readings. The interface uses Chinese labels. Up to six account slots are supported.*

> [!IMPORTANT]
> This unofficial integration uses [mcp-gemini-app](https://github.com/ShawTim/gemini-app2api). Pi can run local tools. Prompts, images and tool results may be sent to the web service. Switching accounts can replay the full conversation under another account. Start in an empty workspace with one account. Read the [data handling notes](SECURITY.md) before connecting.

## Guided setup

On Mac or Windows, send this line to an Orca agent that can run local tools.

```text
Install https://github.com/null287/orca-pi-gemini-web for this project. Diagnose and adapt if needed.
```

**For the installing agent** — Follow [INSTALL.md](INSTALL.md), review the downloaded source, set `ORCA_PI_WEB_PROJECT` for the requested workspace and run `--check` from that same copy. Then use `/bin/bash Install.command --agent` on macOS or `.\Install.cmd --agent` on Windows. If the user only shares a link with no intent, ask before installing. Do not approve permissions, accept terms or bring login data into chat.

**Standalone terminal** · No Orca required. [Download the ZIP](https://github.com/null287/orca-pi-gemini-web/archive/refs/heads/main.zip), review the code and run the command in the extracted folder. Sign in, then use the Chat launcher. Without a project binding, terminal chat starts with tools disabled.

| | macOS · Intel / Apple Silicon | Windows · x64 / ARM64 |
| --- | --- | --- |
| Terminal install | `/bin/bash Install.command --terminal` | `.\Install.cmd --terminal` |
| Start Pi | `Chat.command` | `Chat.cmd` |
| Check | `/bin/bash Install.command --check` | `.\Install.cmd --check` |

| In the private window | What you do |
| --- | --- |
| 1. Sign in | Review Gemini terms. If you agree, type `y` and finish sign-in in the browser. |
| 2. Connect Pi | Save your previous Pi command. Let the wizard copy the new path, paste it under **Settings → Agents → Pi → Command**, and press Enter. |
| 3. Meter | Review the local permissions for Pi Web Meter. Approve only if you trust it. You can skip it. |

Open a new Pi chat, choose **Gemini Auto**, verify a harmless reply and refresh the quota panel. `PREPARED` confirms local files only. See [recovery and rollback](INSTALL.md#状态和恢复--recovery) to resume. The manual steps below are an alternative.

## Manual setup

On Mac run `/bin/bash Install.command` in the extracted directory. The steps below target Windows PowerShell, Orca 1.4.324 and Node 24.x. Git and Python are optional for normal use.

### 1. Download and open the folder

Install [Orca Desktop](https://github.com/stablyai/orca/releases/tag/v1.4.324) and [Node.js with npm](https://nodejs.org/en/download) (choose Node 24.x, at least 24.15.0). Open Orca once.

[Download the ZIP](https://github.com/null287/orca-pi-gemini-web/archive/refs/heads/main.zip) and select **Extract All**. Keep the project in a permanent location. Open the folder containing **package.json** and **bin**, type `powershell` in the File Explorer address bar and press Enter.

```powershell
node --version
npm.cmd --version
orca --version
Test-Path .\package.json
```

Expect three version strings and `True`. Keep using this window. Stop if a command fails.

### 2. Prepare the launcher and panel

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run setup
npm.cmd run doctor
```

Save the full **pi-web.cmd** path and both plugin commands printed by setup. All checks should say `OK`. This verifies files only. No account has been connected and no Orca settings have changed.

The default data folder is `$HOME\.orca-pi-web`. To change it, set `ORCA_PI_WEB_HOME` to a private absolute path outside the repository **before** setup. Set the same value whenever you manage accounts in a new terminal. Never share this folder or the generated plugin.

### 3. Sign in locally

Review the terms applicable to your account at [Gemini](https://gemini.google.com/). **Only if you agree**, run the following command. The flag authorizes the connector to submit acceptance to Google during login.

```powershell
npm.cmd run accounts -- login 1 --accept-terms
```

Open the authorization link in your local browser and finish sign-in. Wait for `槽位 #1 已登录` (slot 1 signed in). Never share the link or callback. Then query your quota.

```powershell
npm.cmd run accounts -- quota 1
```

Look for `remaining` under `current` and `weekly`. If a reading is temporarily missing, check sign-in and refresh later.

### 4. Connect Pi to Orca

![Copy the full generated path into the Pi command field, then select Auto in a new chat](docs/assets/launcher.svg)

1. Go to **Settings → Agents → Pi → Command**. Save the original command.
2. Paste the full path ending in **pi-web.cmd** from step 2. The ellipsis in the diagram stands for the start of your own path.
3. Start a **new Pi chat** in an empty workspace. Select `gemini-web/gemini-auto` explicitly. Send “Reply with OK” to confirm that chat works. Existing sessions retain their previous configuration.

### 5. Install the quota meter

Use the two commands printed by setup. For the default data folder, run the commands below one line at a time. Use the generated **pi-web-meter** folder. The source manifest in `quota-plugin` has blank local paths.

Review the [plugin](quota-plugin/src) first. Both the trusted worker and the local check can run code with your user permissions.

```powershell
$plugin = Join-Path $HOME '.orca-pi-web\integration\pi-web-meter'
orca plugin check "$plugin"
orca plugin install "$plugin" --environment local
```

If Orca returns `approval_required` (exit 3), review the requested permissions, source and paths. If you trust them, rerun the command printed by your local Orca with its own `--approve` fingerprint and `--environment local`. Never copy another user's fingerprint.

Enable the plugin. Click **Gemini Web** in the status bar and select **立即刷新** (refresh now). Confirm the active slot and both quota windows. The optional [native usage menu patch](native/README.md) is only for people building Orca from source.

Keep Pi Web Meter enabled across desktop updates. The optional native patch selects Orca 1.4.324, 1.4.327 or 1.4.329 by source commit.

## Troubleshooting

**Interrupted turn?** Reopen the session in its original workspace and say “Continue”. If Pi still supplies the last question, the bridge keeps it and omits the failed answer. Verify the outcome of any tool action with a missing receipt before repeating it.

**What leaves the machine?** Gemini Web requires a network connection. Recognized restrictions such as “Do not upload” stop the turn before account selection. Text matching can miss instructions. Keep sensitive material offline. See [provider boundaries](docs/provider.md).

If the installer detects a different version, keep the old setup and use a separate empty data folder as described in [Adapt](INSTALL.md#adapt). Do not copy credentials.

| Symptom | What to check |
| --- | --- |
| Command missing | Reopen PowerShell and run `Get-Command node,npm.cmd,orca`. |
| Missing package.json | Open the inner extracted folder. Run `Test-Path .\package.json` again. |
| Unsupported model | The launcher defaults to Neon. Try Auto, particularly on Free or Basic accounts. Check account eligibility and Gemini history settings. |
| Unsure whether login succeeded | Run `npm.cmd run accounts -- status`. Cancellation can also exit normally. |
| No meter | Run `orca plugin list --environment local` and check Pi Web Meter. Open the panel from the sidebar if necessary. |
| Missing paths or stale readings | Use the generated copy. After moving the project or upgrading Node, rerun setup and update the Pi command and plugin settings. Verify the data folder and last refresh time. |

## Rollback

Close Pi sessions, restore the original Pi command and disable Pi Web Meter. Uninstalling the plugin clears its local history. Sign out of the first account with `npm.cmd run accounts -- logout 1 --force`. For other slots use `npm.cmd run accounts -- logout 2`, replacing 2 with the slot number. Local logout does not erase cloud history. Revoke authorization at the service if needed.

[Provider details](docs/provider.md) · [Account guide in Chinese](docs/accounts.md) · [Panel guide in Chinese](docs/panel.md) · [MIT](LICENSE) · [Credits](NOTICE.md)
