#!/usr/bin/env bash
# Verify a newly built SEC02 image without mutating its filesystem.
set -euo pipefail
[[ $# -eq 1 ]]
script="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/runtime-security-refresh.sh"
docker run --rm --platform linux/amd64 --network none --read-only \
  --user node --cap-drop ALL --security-opt no-new-privileges \
  --memory 128m --cpus 1 --pids-limit 32 \
  --mount "type=bind,src=$script,dst=/tmp/runtime-security-refresh.sh,readonly" \
  --entrypoint sh "$1" /tmp/runtime-security-refresh.sh --check
