# Studio Lab

[简体中文](README.zh-CN.md) · [Configuration](docs/configuration.md) · [Security](SECURITY.md) · [Changes](CHANGELOG.md)

A [Magpie](https://usemagpie.ai/docs/plugins) provider for an existing [AIStudio2API](https://github.com/Mag1cFall/AIStudio2API) service. Discover Playground chat models, stream replies and check the health of your account pool from one card. The card can also show anonymous daily usage, cooldowns and login problems for up to five accounts.

**1.4.0 development build.** No public release yet. The plugin has no third-party runtime dependencies. It runs inside Magpie with Bun. The in-app prompts and status text are currently Chinese.

## Connect in three steps

1. **Start your service.** Already running AIStudio2API? Keep your existing setup. Otherwise, [download AIStudio2API](https://github.com/Mag1cFall/AIStudio2API/releases), add an authorized account and start Playground. Studio Lab does not install, start or update that service.
2. **Install the plugin.** From a trusted checkout, run the following from its parent directory. Keep the directory in place. Avoid installing a second copy that serves the same provider.

   ```sh
   magpie plugin add ./magpie-studio-lab
   ```

   Once GitHub access is available to your host, you can instead use `magpie plugin add github:kedoupi/magpie-studio-lab`. To pin a reviewed revision, append `#` and its full commit ID. The GitHub install uses the repository root. No npm publishing step is required.
3. **Sign in to Studio Lab.** Enter the trusted service address (服务地址), for example `https://studio.example.org/team/v1`, and its **model API key**. A root URL also works. Only loopback addresses may use HTTP. Magpie keeps the API key and normalized service URL in its plugin authentication store. Never enter a Google or admin password here.

On the usage card, **测试连接** checks status and lists models without sending a prompt. **刷新状态** refreshes the card. If your host supports actions and details are enabled, **查看详情** opens the day's success, failure, cancellation and rate-limit counts. A listed model may still require a different plan.

## Choose how much to show

| Mode | What you get |
| --- | --- |
| `pool` (default) | Anonymous service status and counts when the server permits them |
| `details` | Direct read of account status, daily requests and cooldowns when already authorized |
| `authenticated` | Optional temporary admin session on an explicitly bound HTTPS service |
| `health` / `off` | Process health only / no status requests |
| `managed` | Compatibility with a separately operated local summary socket |

Start with the default. For more, see [setup and trust boundaries](docs/configuration.md). An admin-only status endpoint does not prevent chatting with a valid model key. The plugin never reports a guessed quota.

## Scope and testing

Supports JSON and streaming chat completions. Image inputs and tool calls depend on the model. No image generation, transcription, Build, Google sign-in or account scheduling. New models may appear after refresh. Magpie controls the final selection.

Tested against the Magpie 0.1.6658 plugin host with simulated AIStudio2API 0.4.1 responses. No live service or plan is required for the tests. See [architecture and local development](docs/architecture.md) for modules, checks and compatibility limits.

Independent project. No affiliation with Google, Magpie or AIStudio2API. Use only accounts and endpoints you are authorized to use. Review the upstream terms, cost and data policies before sending prompts. [MIT license](LICENSE).
