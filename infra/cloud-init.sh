#!/bin/bash
# First boot: the pinned Node.js (the same version as .nvmrc) and two folders.
set -euo pipefail
version=26.15.0
sha256=8cca2e7a67e8e7d21ba7929638b18c5ad1c77a3229c1105b687dd1522b7c3fc6
archive="node-v$version-linux-x64.tar.xz"

# Node.js 26 needs libatomic, which the Ubuntu server image lacks. The lock wait
# is for the image's own first-boot updates.
apt-get -o DPkg::Lock::Timeout=300 update
apt-get -o DPkg::Lock::Timeout=300 install -y --no-install-recommends libatomic1

curl -fsSL --retry 5 --retry-all-errors -o "/tmp/$archive" "https://nodejs.org/dist/v$version/$archive"
echo "$sha256  /tmp/$archive" | sha256sum --check --strict -
tar -xJf "/tmp/$archive" -C /usr/local --strip-components=1
rm "/tmp/$archive"
node --version # fails here, in the boot log, if anything it needs is missing

install -d -o ubuntu -g ubuntu /opt/entitlements /var/lib/entitlements
