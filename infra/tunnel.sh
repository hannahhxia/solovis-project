#!/bin/bash
# Opens the way to the application. Leave it running; Ctrl-C closes it.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=infra/common.sh
source infra/common.sh
echo "Open http://127.0.0.1:$port in your browser. Ctrl-C closes the tunnel."
exec ssh "${ssh_options[@]}" -o ExitOnForwardFailure=yes -N \
  -L "127.0.0.1:$port:127.0.0.1:$port" "ubuntu@$host"
