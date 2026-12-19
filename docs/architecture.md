# Architecture and validation

[Quick start](../README.md) · [Configuration](configuration.md) · [Security](../SECURITY.md) · [Maintenance](../AGENTS.md)

Studio Lab is a JavaScript ES module loaded directly from the repository root. It implements [Magpie provider hooks](https://usemagpie.ai/docs/plugins). No build, install scripts, external runtime packages, service manager or bundled backend are required.

## Data flow

1. `index.mjs` validates settings, normalizes the service URL, and binds it to Magpie's model authentication. It filters the current Playground catalog before dispatch. A cold host discovers models again. Catalog refresh may change available models; verify the final selection in Magpie.
2. `upstream.mjs` sends only JSON chat completions to the login-bound endpoint. It forwards successful JSON or SSE, enforces timeouts, honors cancellation, and reduces failures to known categories. There is no plugin retry. A specific matching plan-limit message can mark a single model as cooling down.
3. `status.mjs` renders the status card and handles anonymous, health-only and optional socket reads. It sends no real quota values to routing. The compatibility socket accepts the ASCII commands `summary` and `details` and closes after a port-bound JSON reply. A `blocked` reply to details permits a summary read.
4. `accounts.mjs` queries status and optionally accounts, usage and cooldowns. It joins usage by unique label and cooldowns by ID. One account snapshot supplies the card counts. Usage and cooldowns can fail independently. Within the five-second card and detail deadlines, authenticated login and reads share 3.8 seconds. Logout has an independent one-second timeout even when a read is cancelled. Admin sessions stay separate from model traffic. See [trust boundaries](../SECURITY.md).

Model requests go to AIStudio2API. Google sign-in, scheduling, billing, endpoint access and account limits remain under the operator's control. This plugin does not install agents or change routing groups.

## Validation

With Node 24 and Bun 1.4, from the repository root:

```sh
npm test
bun test ./tests
```

The suites use generated values, fake transports, temporary directories and loopback servers. They do not require live accounts. To check actual plugin hook integration with a trusted local checkout of Magpie 0.1.6658:

```sh
node tests/host-smoke.mjs /path/to/magpie/internal/plugin/host.js
```

An optional second argument selects a different unpacked plugin directory. The smoke test launches the supplied host with Bun in a temporary home and uses a fake service. It does not inspect your Magpie configuration. This tests the host protocol, not the rendered desktop UI or actual model entitlements. Changes to the upstream admin API require retesting against its schemas.
