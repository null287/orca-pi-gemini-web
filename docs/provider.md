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

Run `node --test test/provider.test.mjs` from the project root. The fixtures exercise the pinned connector with scripted wire frames, synthetic accounts and an in-memory image uploader.
