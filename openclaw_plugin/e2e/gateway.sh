#!/bin/sh
# Installs the plugin the way a user would, then starts the Gateway. Runs in the container.
set -e
mkdir -p ~/.openclaw/workspace-main/memory ~/.openclaw/workspace-voice
cp /plugin/e2e/openclaw.json ~/.openclaw/openclaw.json
echo "The spare key is under the blue flowerpot." > ~/.openclaw/workspace-main/memory/house.md
openclaw() { node /app/openclaw.mjs "$@"; }
openclaw plugins install /plugin --force --accept-capabilities
openclaw config set plugins.entries.openclaw-assist.config '{"agentId":"voice"}' --strict-json
openclaw plugins enable openclaw-assist
exec node /app/openclaw.mjs gateway
