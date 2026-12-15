#!/bin/sh
# SEC02: final Debian 13 images only. Do not use on hosts or live containers.
set -eu
glibc='2.41-12+deb13u6'
openssl='3.5.10-1~deb13u1'

check() {
  for package in libc6 libc-bin; do
    test "$(dpkg-query -W -f='${Version}' "$package")" = "$glibc"
  done
  for package in libssl3t64 openssl-provider-legacy; do
    test "$(dpkg-query -W -f='${Version}' "$package")" = "$openssl"
  done
  node -e 'if(process.versions.node!=="24.24.0" || process.versions.openssl!=="3.5.10")process.exit(1)'
}

case "${1:-}" in
  --upgrade)
    test "$#" -eq 1
    test "$(id -u)" -eq 0
    . /etc/os-release
    test "$ID" = debian
    test "$VERSION_ID" = 13
    test "$VERSION_CODENAME" = trixie
    # Versions are fixed. A missing package or invalid signed APT index
    # fails the build; no broad apt upgrade or fallback to an older version.
    apt-get -o APT::Update::Error-Mode=any update
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends --only-upgrade \
      "libc6=$glibc" "libc-bin=$glibc"
    apt-get clean
    rm -rf -- /var/lib/apt/lists/*
    check
    ;;
  --check)
    test "$#" -eq 1
    check
    ;;
  *)
    echo 'Expected --upgrade (build only) or --check (verification only)' >&2
    exit 1
    ;;
esac
echo RUNTIME_SECURITY_REFRESH_VERIFIED
