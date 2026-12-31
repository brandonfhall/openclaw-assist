# openclaw-assist

Use an [OpenClaw](https://docs.openclaw.ai) agent as the conversation agent in Home
Assistant voice assistants. In development: the OpenClaw plugin works, the Home Assistant
integration isn't written yet.

It has two parts:

- **[OpenClaw plugin](openclaw_plugin/)** (`openclaw_plugin/`): an HTTP route with its own token, tied to one
  agent chosen in the plugin's config.
- **Home Assistant integration** (`custom_components/`): a conversation agent that sends
  what was said to the plugin and speaks the answer.

Home Assistant never holds the OpenClaw gateway token, which gives full owner access.
Speech-to-text, text-to-speech and device control stay with Home Assistant.

## License

[MIT](LICENSE)
