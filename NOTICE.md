# 依赖与署名

- [Pi coding agent](https://github.com/earendil-works/pi)，`@earendil-works/pi-coding-agent@1.11.0`，MIT。项目通过 Pi 的扩展 API 和 RPC 工作。
- [Gemini App gateway](https://github.com/ShawTim/gemini-app2api)，`mcp-gemini-app@0.2.0`，MIT，Copyright (c) 2026 shawtim。项目调用该包的登录、额度、模型和流式传输模块，依赖内部文件布局。升级前须重新验证。
- [Orca](https://github.com/stablyai/orca/tree/d785a30f152398afcc3be6f59f7c3c41b3a38d4c)，1.4.324。可选补丁包含 Orca 的代码上下文并增加用量服务、账号管理和界面。上游 MIT 声明见 [native/LICENSE.orca](native/LICENSE.orca)。

源码包不包含 npm 包的安装副本。每个依赖的许可按其原件执行。项目名称中的 Orca、Pi 和 Gemini 仅用于说明兼容性。此项目由社区维护，未经 Google、Orca 或 Pi 官方背书。开源许可仅覆盖代码，不授予第三方服务使用权。
