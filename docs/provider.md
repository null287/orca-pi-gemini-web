# Gemini Web provider for Pi

The Pi extension is `bridge/index.mjs`. It loads the project's pinned `mcp-gemini-app` connector and gets credentials through the account pool. Set up your account with the project's account command. Review the Gemini Terms of Service first and pass `--accept-terms` only if you agree. See the [account guide](accounts.md) for the login steps in Chinese.

| Pi model | Pi thinking levels |
| --- | --- |
| `gemini-web/gemini-neon` | `low`, `high` |
| `gemini-web/gemini-helium` | `low`, `high` |
| `gemini-web/gemini-auto` | Automatic selection |

The extension passes Pi's normalized conversation, system instructions, enabled tool schemas, tool results and supported images to the connector. The connector builds the request, uploads images, checks attribution and streams the result. Pi executes its own tools through its configured tool runner. Both the tool results and uploaded images may be sent to Gemini when present in the conversation.

The connector can reuse a continuation within the same Pi session and account identity when Pi supplies a session ID and permits caching. A new session uses a fresh context. Conversation history and temporary-chat behavior follow the connector and the selected Gemini mode.

The provider can try another eligible configured account after an explicit quota, rate or model rejection before response generation starts. The requested model stays the same. The new account receives the current Pi conversation to start a fresh request. After generation begins, the stream stays with its account. Cancellation is passed to the connector, and Pi session shutdown clears local continuation state.

## Recovery and data boundaries

A restriction on the next image pauses sending through the user message that contains that image. A recognized ongoing restriction applies while Pi supplies it in the visible history. Start a separate clean session for unrelated, shareable work. The provider also checks the selected login before image uploads, including retries for cached images.

When a user message contains a recognized restriction such as “Do not upload”, the provider stops before selecting an account. For a new topic after that boundary, it skips the earlier conversation and bypasses prefix reuse. System instructions and enabled tool schemas still apply. This check only sees the user text supplied by Pi. It can miss or misinterpret phrasing, cannot inspect image text or retract previous requests, and has no control over other extensions.

The provider can retry a transient connection failure once during credential lookup. It checks the same login before and after the retry. For chat, the bridge waits for HTTP/2 to connect, trying at most four times before handing the connected socket to the transport. It does not retry an ambiguous connection loss after that handoff. Explicit service rejections and connector protocol recovery have separate rules.

When the account pool is busy, wait for the current operation to finish. The bridge can recover an empty lock older than the last boot by over a minute, or an old lock whose owner is confirmed gone. It leaves live and unrecognized locks alone. This recovery does not apply to the installer lock.

Run `node --test test/provider.test.mjs test/pool.test.mjs` from the project root. The fixtures use scripted wire frames, synthetic accounts and an in-memory image uploader.
