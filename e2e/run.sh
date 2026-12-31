#!/usr/bin/env bash
# Runs both halves together: a real Home Assistant, a real OpenClaw Gateway and a fake
# model. Everything is in containers on a network with no way out, and is removed afterwards.
set -euo pipefail
cd "$(dirname "$0")/.."

openclaw_image=ghcr.io/openclaw/openclaw:${OPENCLAW_VERSION:-2026.12.21}
ha_image=ghcr.io/home-assistant/home-assistant:${HA_VERSION:-2026.12.4}
name=openclaw-assist-pair
cleanup() {
  docker rm -fv "$name-ha" "$name-gateway" "$name-model" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap 'kill "${watcher:-}" 2>/dev/null || true; cleanup' EXIT
cleanup

docker network create --internal "$name" >/dev/null
docker run -d --name "$name-model" --network "$name" --network-alias model \
  -v "$PWD/openclaw_plugin/e2e:/e2e:ro" --entrypoint node "$openclaw_image" /e2e/fake-model.mjs >/dev/null
docker run -d --name "$name-gateway" --network "$name" --network-alias gateway \
  -v "$PWD/openclaw_plugin:/plugin:ro" --entrypoint sh "$openclaw_image" /plugin/e2e/gateway.sh >/dev/null
docker run -d --name "$name-ha" --network "$name" \
  -v "$PWD:/repo:ro" --entrypoint sh "$ha_image" -c '
    mkdir -p /config/custom_components
    cp /repo/e2e/homeassistant/configuration.yaml /config/
    cp -r /repo/e2e/homeassistant/custom_components/fake_satellite /config/custom_components/
    cp -r /repo/custom_components/openclaw_assist /config/custom_components/
    exec python3 -m homeassistant --config /config' >/dev/null

code() {
  docker exec "$name-gateway" node /app/openclaw.mjs gateway call openclaw-assist.pair --json |
    sed -n 's/.*"code": *"\([^"]*\)".*/\1/p'
}
for _ in $(seq 60); do
  first=$(code 2>/dev/null) && [ -n "$first" ] && break
  sleep 2
done
second=$(code)

# Stops and starts the Gateway when the test asks for it.
{
  until docker exec "$name-ha" test -e /tmp/stop-gateway; do sleep 1; done
  docker stop -t 5 "$name-gateway"
  while docker exec "$name-ha" test -e /tmp/stop-gateway; do sleep 1; done
  docker start "$name-gateway"
} >/dev/null 2>&1 &
watcher=$!

if ! docker exec "$name-ha" python3 /repo/e2e/e2e.py "$first" "$second"; then
  echo "--- Home Assistant" && docker logs "$name-ha" 2>&1 | tail -40
  echo "--- OpenClaw" && docker logs "$name-gateway" 2>&1 | grep -v startup | tail -20
  exit 1
fi
# Home Assistant's own log must be clean, apart from the failures caused on purpose.
if docker logs "$name-ha" 2>&1 | grep -E 'ERROR|Traceback' ; then
  echo "Home Assistant logged an error." >&2
  exit 1
fi
