# <img src="assets/icon.svg" width="36" height="36" alt=""> Studio Lab for Magpie

[简体中文](README.zh-CN.md) · [Release notes](https://github.com/kedoupi/magpie-studio-lab/releases/tag/v1.4.0) · [Configuration](docs/configuration.md) · [Security](SECURITY.md) · [MIT](LICENSE)

Use your existing [AIStudio2API](https://github.com/Mag1cFall/AIStudio2API) Playground models in [Magpie](https://usemagpie.ai/docs/plugins). Studio Lab discovers chat models, handles ordinary and streaming replies, and shows account availability on the usage card. Optional details show daily results and cooldowns for up to five accounts without displaying their names.

## Install v1.4.0

**Already running AIStudio2API?** Have its trusted service URL and model API key ready. **New to AIStudio2API?** [Download the service](https://github.com/Mag1cFall/AIStudio2API/releases), add an authorized account and start Playground first. The plugin does not install or manage that service.

Run this on the machine running Magpie. Magpie loads the plugin with Bun. No build or npm install is needed.

```sh
magpie plugin add 'github:kedoupi/magpie-studio-lab#v1.4.0'
```

Alternatively, extract the [v1.4.0 source ZIP](https://github.com/kedoupi/magpie-studio-lab/archive/refs/tags/v1.4.0.zip), then run `magpie plugin add ./magpie-studio-lab-1.4.0` from its parent directory. Keep the extracted folder in place. Choose one installation method to avoid duplicate providers. For a fixed revision, replace the tag after `#` with the full reviewed commit ID.

## Connect and verify

1. In Magpie, sign in to **Studio Lab**. Enter the service address (**服务地址**), for example `https://studio.example.org/team/v1`. A root URL also works. HTTP is allowed only on loopback.
2. Enter the **model API key** from that service. Never enter a Google or admin password here. Magpie stores the key and normalized service address in its plugin authentication store.
3. On the usage card, choose **测试连接** to check service status and count chat models without sending a prompt. Select a listed Studio Lab model in your client to try a chat. This can use account quota.

The plugin prompts and card text are in Chinese. **刷新状态** refreshes the card. **查看详情** shows successful, failed, canceled and rate-limited requests when details and card actions are available.

## Choose how much to show

| Mode | What you get |
| --- | --- |
| `pool` (default) | Anonymous service status and counts when the server permits them |
| `details` | Account status, daily requests and cooldowns when already authorized |
| `authenticated` | Optional temporary admin session on an explicitly bound HTTPS service |
| `health` / `off` | Process health only / no status requests |
| `managed` | Compatibility with a separately operated local summary socket |

Start with the default. If status requires admin access, keep authentication enabled. Chats can still work with the model key. See [setup and trust boundaries](docs/configuration.md) before enabling details. Counts do not measure remaining quota.

## If a model is missing

Check that Playground is running and Magpie's subscription account discovery is enabled. Refresh the catalog and check Magpie's model selection. A listed model may still require a different plan. Image inputs and tool calls depend on the model. Studio Lab excludes Build, image generation and transcription. AIStudio2API handles Google sign-in and account scheduling.

## Compatibility

Tested with the Magpie 0.1.6658 host and a simulated backend. Separate live tests against AIStudio2API 0.4.1 verified ordinary and streaming Flash Lite replies. See [architecture and offline tests](docs/architecture.md) and the [changelog](CHANGELOG.md).

Independent project. No affiliation with Google, Magpie or AIStudio2API. Use authorized accounts and endpoints only. Review upstream terms, costs and data policies before sending prompts.
