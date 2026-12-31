# Claude — openclaw-assist

A bridge between Home Assistant voice assistants and one OpenClaw agent: an OpenClaw
plugin in `openclaw_plugin/` and a Home Assistant integration in `custom_components/`.
HACS installs the integration from this repo and manages only one integration per repo.

- **User docs:** [README.md](README.md), [openclaw_plugin/README.md](openclaw_plugin/README.md)
- **How it works:** [ARCHITECTURE.md](ARCHITECTURE.md)

## Rules

- **Public repo.** No secrets, internal hostnames, IP addresses or household names, in
  code, tests, logs, issues or commit messages. Use `example.com` and `192.0.2.x`.
- **Never use the gateway token.** The plugin issues its own token, stores only its hash,
  and can revoke it.
- **The agent is fixed in the plugin's config.** A request can't choose another one.
- **Keep the plugin thin.** OpenClaw's plugin APIs are experimental, so use only
  documented ones, and none that are marked deprecated.
- **Out of scope:** speech engines, device control and dashboards.
- **Write our own code.** Don't copy it from other projects.
- Third-party actions are pinned to a commit SHA with the release in a comment;
  GitHub's own `actions/*` stay on major tags.
- **No scar tissue** in docs or comments: say how things work and why, not what changed.

## Keep docs in sync

| Changed | Update |
|---|---|
| Setting, command or HTTP API | `openclaw_plugin/README.md` |
| Flow, module or design choice | `ARCHITECTURE.md`, diagrams included |
| Anything a user would notice | `version` in `openclaw_plugin/package.json` and `openclaw_plugin/CHANGELOG.md` |

## Validate

```sh
./scripts/check-private.sh              # no private IP addresses in tracked files
cd openclaw_plugin && npm test          # unit tests, no dependencies
./openclaw_plugin/e2e/run.sh            # real OpenClaw in Docker with a fake model
```

The end-to-end test runs on a Docker network with no way out and removes its containers.
Set `OPENCLAW_VERSION` to test another release. CI runs everything on each PR, and the
end-to-end test weekly against the newest OpenClaw.
