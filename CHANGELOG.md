# Changelog

## 1.4.0 — unreleased

- Standalone Magpie provider with English and Chinese installation guides.
- Optional account details, daily statistics and cooldowns directly from AIStudio2API, with separate HTTP status and model access.
- Explicit HTTPS admin session mode. The default pool mode sends no admin or model credentials to status endpoints.
- Fixed-port sign-ins bind the model key to the selected port. Sign in again when migrating an unbound credential.
- Existing manager integrations use a portable socket location. See [migration details](docs/configuration.md).
- Preserves Playground model discovery, streaming, model-specific cooldown detection and the ten-minute Research Max deadline.
