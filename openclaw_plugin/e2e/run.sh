#!/usr/bin/env bash
# Runs the plugin in a real OpenClaw Gateway with a fake model. Everything is in
# containers on a network with no way out, and is removed afterwards.
set -euo pipefail
cd "$(dirname "$0")/.."

image=ghcr.io/openclaw/openclaw:${OPENCLAW_VERSION:-2026.12.21}
name=openclaw-assist-e2e
cleanup() {
  docker rm -fv "$name-gateway" "$name-model" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

docker network create --internal "$name" >/dev/null
docker run -d --name "$name-model" --network "$name" --network-alias model \
  -v "$PWD/e2e:/e2e:ro" --entrypoint node "$image" /e2e/fake-model.mjs >/dev/null
docker run -d --name "$name-gateway" --network "$name" --network-alias gateway \
  -v "$PWD:/plugin:ro" --entrypoint sh "$image" /plugin/e2e/gateway.sh >/dev/null

if ! docker exec "$name-gateway" node /plugin/e2e/e2e.mjs; then
  docker logs "$name-gateway" 2>&1 | grep -v 'startup' | tail -30
  exit 1
fi
