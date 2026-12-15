#!/usr/bin/env bash
# New image-build gate only. Historical signed releases remain verifiable.
set -euo pipefail
[[ $# -eq 1 ]]
script="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/runtime-package-managers.sh"
docker run --rm --platform linux/amd64 --network none --read-only \
  --user node --cap-drop ALL --security-opt no-new-privileges \
  --memory 128m --cpus 1 --pids-limit 32 \
  --mount "type=bind,src=$script,dst=/tmp/runtime-package-managers.sh,readonly" \
  --entrypoint sh "$1" /tmp/runtime-package-managers.sh --check
