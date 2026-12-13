#!/usr/bin/env bash
set -euo pipefail
# Offline systemd parser only. Never install units, start daemons or reboot.
services="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
vendor=/usr/lib/systemd/system
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
tree="$work/units"
mkdir -p "$tree"/{docker.service.d,docker.socket.d,sockets.target.wants,multi-user.target.wants}
for unit in docker.service docker.socket containerd.service; do
  cp "$vendor/$unit" "$tree/$unit"
done
for unit in ovranto-vps-boot-guardian.service ovranto-vps-resume.service; do
  # Parser fixture only: the real Node entrypoint is checked by tooling tests.
  sed 's@/usr/local/bin/node @/usr/bin/true @g' "$services/$unit" > "$tree/$unit"
done
for unit in docker.service docker.socket; do
  sed 's@/usr/local/bin/node @/usr/bin/true @g' \
    "$services/vps-boot/$unit.d/90-ovranto-vps-boot.conf" \
    > "$tree/$unit.d/90-ovranto-vps-boot.conf"
done
ln -s ../docker.socket "$tree/sockets.target.wants/docker.socket"
ln -s ../docker.service "$tree/multi-user.target.wants/docker.service"
ln -s ../containerd.service "$tree/multi-user.target.wants/containerd.service"
verify() {
  SYSTEMD_UNIT_PATH="$tree:$vendor" systemd-analyze verify --man=no --generators=no \
    default.target sockets.target multi-user.target \
    "$tree/docker.socket" "$tree/docker.service" \
    "$tree/ovranto-vps-boot-guardian.service" "$tree/ovranto-vps-resume.service"
}
cycle='ordering cycle|cyclic ordering|order is cyclic'
if ! verify > "$work/positive.log" 2>&1; then
  cat "$work/positive.log" >&2
  exit 1
fi
if grep -Eiq "$cycle" "$work/positive.log"; then
  cat "$work/positive.log" >&2
  exit 1
fi
# Negative control: restore vendor socket default dependencies. This is the
# original cold-boot cycle, even if systemd resolves it by deleting a job.
drop="$tree/docker.socket.d/90-ovranto-vps-boot.conf"
sed -i '/^DefaultDependencies=no$/d' "$drop"
verify > "$work/negative.log" 2>&1 || true
if ! grep -Eiq "$cycle" "$work/negative.log"; then
  cat "$work/negative.log" >&2
  echo 'Expected original Docker socket boot ordering cycle' >&2
  exit 1
fi
echo 'VPS cold-boot graph PASS: complete target graph acyclic; original socket ordering rejected. No service activation.'
