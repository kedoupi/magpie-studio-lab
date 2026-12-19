# Studio Lab development

Read [the user guide](README.md), [architecture](docs/architecture.md) and [security notes](SECURITY.md) before changing provider behavior.

- Keep the root entry directly loadable by Magpie. List every runtime module in the package manifest.
- Keep service administration, model access and display data separate. Preserve the explicit opt-in for detailed account reads and the URL binding for authentication.
- Use synthetic test data. Never put real account data, tokens, private paths or provider responses in examples or diagnostics.
- Run both test suites from the architecture guide. For packaging changes check the unpacked package with a local host and confirm that no private files are present.
- Keep both quick starts in sync. Document compatibility changes in the changelog.
