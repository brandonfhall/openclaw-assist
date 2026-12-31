# Architecture

How a spoken question travels from Home Assistant to an OpenClaw agent and back.

## In Home Assistant

```mermaid
flowchart TD
  Q["Question from the voice pipeline"] --> ROOM["conversation.py:<br/>look up the device's room"]
  ROOM --> READ["api.py: ask the plugin,<br/>read the answer in the background"]
  READ --> WAIT{"New text within<br/>6 seconds?"}
  WAIT -->|"yes"| SAY["Speak it"]
  SAY -->|"more to come"| WAIT
  SAY -->|"finished"| END["Done"]
  WAIT -->|"no"| LATER["Say 'I'll get back to you'<br/>and end the pipeline"]
  LATER --> REST["Wait for the rest<br/>of the answer"]
  REST --> IDLE{"Device idle?"}
  IDLE -->|"no: look again<br/>each second"| IDLE
  IDLE -->|"yes"| ANN["Announce it"]
```

Typed questions, and devices that can't play announcements, wait for the whole answer. An
answer that can't be announced within 5 minutes is dropped and logged.

## In the OpenClaw plugin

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
| `custom_components/openclaw_assist/api.py` | Calls the plugin's HTTP API |
| `custom_components/openclaw_assist/config_flow.py` | Setup screen, and pairing again after a revoke |
| `custom_components/openclaw_assist/conversation.py` | The conversation agent and late announcements |
| `custom_components/openclaw_assist/__init__.py` | Connects at startup, revokes the token on removal |
| `openclaw_plugin/openclaw.plugin.json` | Plugin id and settings schema |
| `openclaw_plugin/index.js` | Registers the HTTP route and the `pair`, `list` and `revoke` admin methods |
| `openclaw_plugin/src/http.js` | Checks requests, streams answers, turns errors into codes |
| `openclaw_plugin/src/clients.js` | Pairing codes, token hashes, revoking |
| `openclaw_plugin/src/agent.js` | Runs the turn and turns message snapshots into new words |
| `openclaw_plugin/test/` | Unit tests |
| `openclaw_plugin/e2e/` | Real OpenClaw in Docker with a scripted model |
| `e2e/` | Real Home Assistant and real OpenClaw together, with a pretend voice device |

## What it stores

| What | Where |
|---|---|
| Address, token and client ID | Home Assistant's config entry, so also its backups |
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
| An announcement waits until the device is idle | Home Assistant cuts off whatever the device is doing to play one |
| Redirects are refused | Following one could send the token to another host |
| One question at a time per conversation | Two turns writing to one session would mix their history. The second gets `conversation_busy` |
| Plain JavaScript, no dependencies | Nothing to build, and nothing else to update |
