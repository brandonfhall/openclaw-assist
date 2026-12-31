# OpenClaw plugin

Gives Home Assistant a way to ask one OpenClaw agent a question, without the Gateway token.

## Install

Needs OpenClaw 2026.12.21 or newer. On the Gateway host, from a clone of this repo:

```sh
openclaw plugins install ./openclaw_plugin --force --accept-capabilities
openclaw config set plugins.entries.openclaw-assist.config '{"agentId":"voice"}' --strict-json
openclaw plugins enable openclaw-assist
```

Then restart the Gateway. `--force` confirms a plugin that doesn't come from ClawHub.

| Setting | Default | |
|---|---|---|
| `agentId` | required | The agent that answers. Requests can't choose another one |
| `timeoutSeconds` | 300 | How long one answer may take |

## The agent

Anyone who can talk to the speaker can use every tool this agent has, so give it its own
entry with a short `tools.allow` list. To let it search another agent's notes, add that
folder to its `memory.search.extraPaths`:

```json
{
  "agents": {
    "entries": {
      "voice": {
        "tools": { "allow": ["memory_search", "memory_get", "web_search"] },
        "memory": { "search": { "extraPaths": ["/path/to/main-workspace/memory"] } }
      }
    }
  }
}
```

## Pair and revoke

These need the Gateway's admin access:

```sh
openclaw gateway call openclaw-assist.pair --params '{"label":"Home Assistant"}' --json
openclaw gateway call openclaw-assist.list --json
openclaw gateway call openclaw-assist.revoke --params '{"id":"<client id>"}' --json
```

A pairing code works once, for 10 minutes, and is cancelled by a Gateway restart. Revoking
also stops an answer that is in progress.

## HTTP API

Under `/openclaw-assist/v1` on the Gateway's port. Everything except pairing needs
`Authorization: Bearer <token>`. Errors are `{"error": "<code>"}`.

| Request | Body | Response |
|---|---|---|
| `POST /pair` | `{"code"}` | `{"protocol", "agent", "token", "client_id"}` |
| `GET /status` | | `{"protocol", "agent"}` |
| `POST /ask` | `{"conversation_id", "text", "room"?}` | One JSON object per line, see below |
| `DELETE /pair` | | Removes the caller's own token |

`/ask` streams `{"type":"text","text"}` pieces, then `{"type":"done","text"}` with the whole
answer, or `{"type":"error","error"}`. The same `conversation_id` continues a conversation,
one question at a time. Closing the connection stops the answer.
