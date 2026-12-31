# openclaw-assist

Use an [OpenClaw](https://docs.openclaw.ai) agent as the conversation agent in Home
Assistant voice assistants.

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
| Home Assistant integration | `custom_components/openclaw_assist/` | A conversation agent that sends what was said to the plugin and speaks the answer |

- Home Assistant never holds the OpenClaw Gateway token, which gives full owner access.
- Speech-to-text, text-to-speech and device control stay with Home Assistant.

- A slow answer doesn't hold up the voice device: it says "I'll get back to you" after 6
  seconds, then announces the answer when it's ready and the device is free.

## Install

Needs Home Assistant 2026.12 and OpenClaw 2026.12.21, or newer.

1. Install the [OpenClaw plugin](openclaw_plugin/README.md) on the Gateway and create a
   pairing code.
2. In HACS, open **Custom repositories**, add `https://github.com/brandonfhall/openclaw-assist`
   as an **Integration**, download **OpenClaw Assist** and restart Home Assistant.
3. In **Settings → Devices & services → Add integration**, pick **OpenClaw Assist** and enter
   the Gateway's address and the code.
4. In **Settings → Voice assistants**, open your assistant, choose the OpenClaw conversation
   agent, and keep **Prefer handling commands locally** on so lights and timers don't need
   OpenClaw.

To give the agent the room's name, assign the voice device to an area. Removing the
integration also revokes its token.

## Documentation

- [Plugin: install, settings, pairing and HTTP API](openclaw_plugin/README.md)
- [How it works](ARCHITECTURE.md): the path of a question, pairing, and which file does what
- [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE)
