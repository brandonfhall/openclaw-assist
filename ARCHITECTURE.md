# Architecture

How the OpenClaw plugin works. The Home Assistant integration is its only intended caller.

## Path of a question

```mermaid
sequenceDiagram
  participant HA as Home Assistant
  participant H as http.js
  participant C as clients.js
  participant A as agent.js
  participant O as OpenClaw runtime

  HA->>H: POST /ask with token, text, room, conversation ID
  H->>C: authenticate(token)
  C-->>H: client, or 401
  H->>H: check size and fields, or 400
  H->>A: ask(text, room, conversation ID)
  A->>O: find or create the conversation's session
  A->>O: runEmbeddedAgent(configured agent, text, voice instructions)
  loop while the model writes
    O-->>A: message so far
    A-->>H: only the new words
    H-->>HA: text line
  end
  O-->>A: finished answer
  A-->>H: whole answer
  H-->>HA: done line
```

The turn is a normal OpenClaw turn, so the agent's own model, memory and tool limits apply.
The plugin adds instructions to keep the answer short and speakable, and marks the caller as
not the owner.

## Pairing

```mermaid
sequenceDiagram
  participant U as Admin
  participant G as Gateway
  participant C as clients.js
  participant S as OpenClaw state
  participant HA as Home Assistant

  U->>G: gateway call openclaw-assist.pair
  G->>C: createCode()
  C-->>U: one-use code, valid 10 minutes
  U->>HA: type in the address and code
  HA->>C: POST /pair with the code
  C->>S: save the token's hash
  C-->>HA: token
```

Codes are kept in memory only, so a Gateway restart cancels them. After 10 wrong codes in a
minute, pairing is refused until the minute has passed.

## Files

| File | Does |
|---|---|
| `openclaw_plugin/openclaw.plugin.json` | Plugin id and settings schema |
| `openclaw_plugin/index.js` | Registers the HTTP route and the `pair`, `list` and `revoke` admin methods |
| `openclaw_plugin/src/http.js` | Checks requests, streams answers, turns errors into codes |
| `openclaw_plugin/src/clients.js` | Pairing codes, token hashes, revoking |
| `openclaw_plugin/src/agent.js` | Runs the turn and turns message snapshots into new words |
| `openclaw_plugin/test/` | Unit tests |
| `openclaw_plugin/e2e/` | Real OpenClaw in Docker with a scripted model |

## What it stores

| What | Where |
|---|---|
| Per client: token hash, ID, label, creation time | OpenClaw's plugin state |
| Conversations | OpenClaw's normal sessions, under `agent:<agentId>:openclaw-assist:<hash>` |

The hash covers the client and the conversation ID, so two clients can't reach each other's
conversations.

## Design choices

| Choice | Reason |
|---|---|
| Own token instead of the Gateway token | The Gateway token gives full owner access, and Home Assistant would copy it into its backups |
| Agent fixed in the config | A leaked token reaches that one agent only |
| Admin methods instead of a command | OpenClaw doesn't support other processes writing to its state while the Gateway runs |
| One open connection per question, no job queue | The caller can wait as long as it wants, and closing the connection stops the turn |
| One question at a time per conversation | Two turns writing to one session would mix their history. The second gets `conversation_busy` |
| Plain JavaScript, no dependencies | Nothing to build, and nothing else to update |
