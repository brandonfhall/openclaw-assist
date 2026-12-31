#!/usr/bin/env bash
# Fail if a tracked file contains a private (RFC 1918) IPv4 address.
set -euo pipefail
cd "$(dirname "$0")/.."

pattern='(^|[^0-9.])(10\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01])|192\.168)\.[0-9]{1,3}\.[0-9]{1,3}([^0-9.]|$)'
status=0
git grep -nIE "$pattern" -- . || status=$?
case $status in
  0) echo "Private address found." >&2; exit 1 ;;
  1) echo "No private addresses." ;;
  *) exit "$status" ;;
esac
