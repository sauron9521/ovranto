#!/usr/bin/env bash
# Synthetic physical copy only. No caller-supplied source, destination or credentials.
set -euo pipefail
[[ "$#" == 0 ]]
root="$(cd "$(dirname "$0")" && pwd)"
source_image='postgres:17-alpine@sha256:526f86d93c6ea08fd3f1fe5605650cacc781b2c6013169a0ad8f42c7d3d84f32'
target_image='ghcr.io/sauron9521/ovranto-postgres-recovery@sha256:242591a0e2aa1bdd7356144fbb951b7ffc4111917fc59e847fd1641f587bfd76'
# Require immutable, locally acquired images. The separate manual workflow
# verifies the receipt and attestations before pulling the recovery image.
for image in "$source_image" "$target_image"; do
  [[ "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")" == linux/amd64 ]]
done
work="$(mktemp -d)"
volume="ovranto-copy-fixture-$(basename "$work")"
created=false
cleanup() {
  if [[ "$created" == true ]]; then
    [[ "$(docker volume inspect --format '{{index .Labels "ovranto.fixture"}}' "$volume")" == "$volume" ]] &&
      docker volume rm "$volume" >/dev/null
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
if docker volume inspect "$volume" >/dev/null 2>&1; then
  echo 'Unexpected fixture volume collision' >&2
  exit 1
fi
[[ "$(docker volume create --label "ovranto.fixture=$volume" "$volume")" == "$volume" ]]
created=true
common=(--pull never --rm --platform linux/amd64 --network none --read-only
  --cap-drop ALL --security-opt no-new-privileges --memory 768m
  --cpus 2 --pids-limit 128 --shm-size 64m)
docker run "${common[@]}" --user root --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER \
  --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=8m \
  --mount "type=volume,src=$volume,dst=/copy,volume-nocopy" \
  --entrypoint sh "$source_image" -ec 'chown 70:70 /copy; chmod 700 /copy'
docker run "${common[@]}" --user 70:70 \
  --tmpfs /tmp:rw,nosuid,nodev,size=512m,mode=1777 \
  --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=8m,mode=0700,uid=70,gid=70 \
  --mount "type=volume,src=$volume,dst=/copy,volume-nocopy" \
  --mount "type=bind,src=$root/physical-copy-source.sh,dst=/fixture.sh,readonly" \
  --entrypoint sh "$source_image" /fixture.sh
docker run "${common[@]}" --user 70:70 \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m,mode=1777 \
  --tmpfs /run/postgresql:rw,nosuid,nodev,size=8m,mode=0775,uid=70,gid=70 \
  --mount "type=volume,src=$volume,dst=/var/lib/postgresql/data,volume-nocopy" \
  --mount "type=bind,src=$root/physical-copy-target.sh,dst=/fixture.sh,readonly" \
  --entrypoint sh "$target_image" /fixture.sh
[[ "$(docker volume inspect --format '{{index .Labels "ovranto.fixture"}}' "$volume")" == "$volume" ]]
docker volume rm "$volume" >/dev/null
created=false
echo 'SYNTHETIC_PHYSICAL_COPY_PASS'
