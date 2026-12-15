#!/bin/bash
# Copies the committed code to the server, builds it there and starts it. Nothing
# on the server can reach the repository: no GitHub login is put there.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=infra/common.sh
source infra/common.sh

echo "Deploying commit $(git rev-parse --short HEAD) to $host"
for attempt in $(seq 1 30); do
  on_server true 2>/dev/null && break
  if [ "$attempt" -eq 30 ]; then
    on_server true || true # once more, showing why
    echo "Cannot reach the server by SSH." >&2
    exit 1
  fi
  sleep 5
done
# What first boot installed decides, not cloud-init's own exit status.
version="v$(cat .nvmrc)"
if ! on_server "cloud-init status --wait >/dev/null; test \"\$(node --version)\" = $version"; then
  echo "First boot did not install Node.js $version. See infra/README.md." >&2
  exit 1
fi

git archive --format=tar HEAD |
  on_server 'rm -rf /opt/entitlements/next && mkdir /opt/entitlements/next &&
    tar -x -C /opt/entitlements/next'

on_server bash -s <<'REMOTE'
set -euo pipefail
cd /opt/entitlements/next
# </dev/null: nothing here may read the rest of this script.
npm ci </dev/null
npm run build </dev/null

sudo systemctl stop entitlements 2>/dev/null || true
cd /opt/entitlements
rm -rf current
mv next current
cd current
if [ ! -f /var/lib/entitlements/db.sqlite3 ]; then
  node apps/api/dist/cli/db-init.js --database /var/lib/entitlements/db.sqlite3
fi
sudo install -m 644 infra/entitlements.service /etc/systemd/system/entitlements.service
sudo systemctl daemon-reload
sudo systemctl enable --now entitlements

for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:3100/health/ready >/dev/null 2>&1; then
    echo "Running and ready."
    exit 0
  fi
  sleep 1
done
sudo journalctl -u entitlements --no-pager | tail -n 30
exit 1
REMOTE
