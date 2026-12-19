# Configuration · 配置说明

[English quick start](../README.md) · [中文快速开始](../README.zh-CN.md)

The default connection needs only a service URL and model API key. Change options in Magpie's plugin settings. Reconnect after changing the service or switching between a URL and a fixed port. Earlier fixed-port credentials without an endpoint binding must be re-entered. A remote service requires HTTPS. Never put secrets in URLs, plugin options, shell history or a repository.

默认连接只要服务地址和模型密钥。更换地址或切换固定端口后请重新登录。旧版固定端口登录没有地址绑定，升级后须重新登录。远程服务须用 HTTPS。不要把凭据放进地址、插件选项、命令历史或仓库。

```json
{"statusMode":"pool","maxConcurrency":5,"requestTimeoutMs":150000,"diagnostics":false}
```

| Option | Meaning · 说明 |
| --- | --- |
| `maxConcurrency` | 1–5, declared to Magpie. 并发上限由宿主执行，不代表账号余量。 |
| `requestTimeoutMs` | 1000–600000 ms to response headers. 仅限制等待响应头。Deep Research Max Preview 04-2026 and its search alias always have a 600 s total deadline including the stream. 两项研究型号固定总时限 10 分钟，调用端可提前取消。 |
| `port` | Optional integer 1024–65535 for a fixed loopback service. 指定后只询问密钥，不再询问地址。 |
| `diagnostics` | Log only fixed chat error categories and status codes. 默认关闭，仅输出固定错误类别及状态码。 |

## Status modes · 状态模式

- `pool` reads anonymous `/api/status`. `health` reads only `/health`. `off` makes no status requests. 默认查汇总，健康检查只代表进程在线，关闭后不查询状态。
- `details` also reads `/api/accounts`, `/api/usage` and `/api/cooldowns` without credentials. Use only with a trusted service you administer that already permits this access. 明细模式仅用于已授权读取这些接口的可信服务。不要为了插件关闭管理认证。
- `authenticated` uses the same endpoints with a temporary admin session. No automatic switch between modes. 管理登录完全可选，失败时不会自动尝试其他接口。
- `managed` needs a fixed port and a separately supplied local socket at `~/.config/magpie-studio-lab/control.sock`. No manager is bundled. 兼容已有本机管理器，旧部署需自行适配套接字位置。普通安装无需管理器。

## Optional admin session · 可选管理授权

**An admin session has full administrative privileges.** Only enable this in an isolated, trusted plugin environment. Other plugins and child processes in the same environment may be able to read these variables. If this is unacceptable, stay with `pool`, `health` or `off`.

**管理会话拥有完整后台权限。** 同一环境的其他插件或子进程可能读到这些变量。只在隔离且可信的环境使用。无法保证隔离时请保持汇总、健康检查或关闭查询。

1. Use a secret manager to inject these variables into the process that launches Magpie. Do not commit an environment file. 已启动的桌面进程不一定继承终端环境，请用密钥管理工具向启动进程注入变量。
   - `STUDIO_LAB_ADMIN_URL` must exactly match the normalized HTTPS model URL including any prefix and final `/v1`, e.g. `https://studio.example.org/team/v1`. 地址须与登录服务完全一致，末尾不加斜杠。固定端口或 HTTP 不能使用管理密码。
   - `STUDIO_LAB_ADMIN_USER` and `STUDIO_LAB_ADMIN_PASSWORD` are the service administrator's credentials. 仅填该服务的后台凭据，绝非 Google 凭据或模型密钥。
2. Set `{"statusMode":"authenticated"}` and refresh the card. A read signs in with remember disabled, uses only the returned session cookie for the admin endpoints and attempts logout even on cancellation. Admin credentials and cookies are never saved by this plugin. A failed logout can leave a session active until server expiry. 每次读取临时登录，读取后尝试注销，取消时也会尝试注销。若注销失败，会话可能持续到服务端过期。
3. To turn it off, switch to `pool`, remove the injected variables and restart the host. 改回默认模式，撤销变量并重启宿主。模型密钥与管理会话相互独立。

## Interpreting the card · 读懂状态卡

Daily counts start at midnight in Asia/Shanghai. Success rate excludes cancellations. Rate-limited requests are already included in total requests. Cooldown shows the earliest active expiry for each scope. Duplicate labels or inconsistent totals make today's data unavailable. 账号按服务返回顺序编号。成功率为成功次数除以成功和失败次数之和，限流已包含在总请求里。重复标签或统计总数不一致时显示未知。仅前述明细模式和兼容管理器能展示明细，账号超过五个只显示汇总。
