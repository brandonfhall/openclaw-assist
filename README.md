# openclaw-assist

Use an [OpenClaw](https://docs.openclaw.ai) agent as the conversation agent in Home
Assistant voice assistants. In development: the OpenClaw plugin works, the Home Assistant
integration isn't written yet.

```mermaid
flowchart LR
  SPK["Voice device"]

  subgraph HA["Home Assistant"]
    STT["Speech to text"]
    LOCAL{"Home Assistant<br/>understands it?"}
    INT["This repo:<br/>integration"]
    TTS["Text to speech"]
  end

  subgraph OC["OpenClaw Gateway"]
    PLUG["This repo:<br/>plugin"]
    AGENT["One agent,<br/>its own tool list"]
  end

  SPK -->|"audio"| STT --> LOCAL
  LOCAL -->|"yes: lights, timers"| TTS
  LOCAL -->|"no: question"| INT
  INT -->|"text, room, own token"| PLUG
  PLUG -->|"runs a turn"| AGENT
  AGENT -->|"answer, streamed"| PLUG
  PLUG --> INT --> TTS
  TTS -->|"audio"| SPK
```

| Part | Folder | Does |
|---|---|---|
| [OpenClaw plugin](openclaw_plugin/README.md) | `openclaw_plugin/` | An HTTP API with its own token, tied to one agent chosen in the plugin's config |
| Home Assistant integration | `custom_components/` | A conversation agent that sends what was said to the plugin and speaks the answer |

- Home Assistant never holds the OpenClaw Gateway token, which gives full owner access.
- Speech-to-text, text-to-speech and device control stay with Home Assistant.

## Documentation

- [Install and use the plugin](openclaw_plugin/README.md)
- [How it works](ARCHITECTURE.md): the path of a question, pairing, and which file does what
- [Plugin changelog](openclaw_plugin/CHANGELOG.md)

## License

[MIT](LICENSE)
