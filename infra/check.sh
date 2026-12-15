#!/bin/bash
# Evidence for a deployment: what is closed, and what the tunnel reaches.
# Prints PASS or FAIL for each and exits 1 if any failed.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=infra/common.sh
source infra/common.sh

failed=0
result() { # result <status> <what>
  if [ "$1" -eq 0 ]; then echo "PASS  $2"; else echo "FAIL  $2"; failed=1; fi
}

# First that the server is there at all: closed ports on a stopped server or a
# stale address would otherwise look like success.
status=0
on_server true || status=1
result "$status" "SSH reaches the server"
[ "$status" -eq 0 ] || exit 1

group=$(terraform -chdir=infra output -raw security_group_id)
instance=$(terraform -chdir=infra output -raw instance_id)
region=$(terraform -chdir=infra output -raw region)

# A second group added by hand would open ports the rules below do not show.
status=0
attached=$(aws ec2 describe-instances --region "$region" --instance-ids "$instance" \
  --query 'Reservations[].Instances[].NetworkInterfaces[].Groups[].GroupId' --output text)
[ "$attached" = "$group" ] || status=1
result "$status" "the server has this one security group"

rules=$(aws ec2 describe-security-group-rules --region "$region" \
  --filters "Name=group-id,Values=$group" \
  --query 'SecurityGroupRules[?!IsEgress].[IpProtocol,FromPort,ToPort,CidrIpv4]' \
  --output text)
status=0
echo "$rules" | awk 'END { exit NR == 1 ? 0 : 1 }' || status=1
echo "$rules" | awk '$1 == "tcp" && $2 == 22 && $3 == 22 && $4 ~ /\/32$/ { ok = 1 }
  END { exit ok ? 0 : 1 }' || status=1
result "$status" "the only inbound rule is SSH from one address"

status=0
for tried in "$port" 80 443; do
  if curl -s -o /dev/null --max-time 5 "http://$host:$tried/"; then status=1; fi
done
result "$status" "no web port answers from outside"

status=0
listening=$(on_server "ss -ltnH 'sport = :$port' | awk '{print \$4}'")
[ "$listening" = "127.0.0.1:$port" ] || status=1
result "$status" "the application listens on loopback only"

if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$port/"; then
  echo "Port $port is in use on this computer: close the tunnel or app using it." >&2
  exit 1
fi
ssh "${ssh_options[@]}" -o ExitOnForwardFailure=yes -N \
  -L "127.0.0.1:$port:127.0.0.1:$port" "ubuntu@$host" &
tunnel=$!
trap 'kill "$tunnel" 2>/dev/null || true' EXIT
base="http://127.0.0.1:$port"
for _ in $(seq 1 20); do
  curl -fs -o /dev/null "$base/health/ready" && break
  sleep 1
done
status=0
kill -0 "$tunnel" 2>/dev/null || status=1
result "$status" "the tunnel is open"

status=0
curl -fs "$base/v1/accounts/acct_000001/entitlements/portfolios.max" |
  grep -q '"policyRevision"' || status=1
result "$status" "a check is answered through the tunnel"

status=0
code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: example.com' "$base/health/ready")
case "$code" in 4??) ;; *) status=1 ;; esac
result "$status" "a request naming another host is refused ($code)"

exit "$failed"
