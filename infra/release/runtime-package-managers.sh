#!/bin/sh
# Only for final images derived from the reviewed official Node Debian base.
# Do not run this on a host or in a dependency-install/build stage.
set -eu

check_absent() {
  for tool in npm npx corepack pnpm pnpx yarn yarnpkg; do
    if command -v "$tool" >/dev/null 2>&1; then
      echo "Unexpected runtime package manager: $tool" >&2
      exit 1
    fi
    test ! -e "/usr/local/bin/$tool"
    test ! -L "/usr/local/bin/$tool"
  done
  for path in /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/lib/node_modules/pnpm /usr/local/lib/node_modules/yarn /opt/yarn-v*; do
    test ! -e "$path"
    test ! -L "$path"
  done
  # Preserve Node, its nodejs alias, and the Debian/Node entrypoint.
  test -x /usr/local/bin/node
  test -x /usr/local/bin/nodejs
  test -x /usr/local/bin/docker-entrypoint.sh
  node -e 'if (process.versions.node.split(".")[0] !== "24") process.exit(1)'
}

case "${1:-}" in
  --strip)
    test "$#" -eq 1
    test "$(id -u)" -eq 0
    rm -f -- /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/pnpm /usr/local/bin/pnpx /usr/local/bin/yarn /usr/local/bin/yarnpkg
    rm -rf -- /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/lib/node_modules/pnpm /usr/local/lib/node_modules/yarn /opt/yarn-v*
    check_absent
    ;;
  --check)
    test "$#" -eq 1
    check_absent
    ;;
  *)
    echo 'Expected --strip (build only) or --check (verification only)' >&2
    exit 1
    ;;
esac
echo RUNTIME_PACKAGE_MANAGERS_ABSENT
