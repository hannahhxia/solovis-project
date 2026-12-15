# Shared by deploy.sh, tunnel.sh and check.sh. Run from the repository root.
key="${SSH_KEY:-$HOME/.ssh/solovis-b1}"
port=3100
host=$(terraform -chdir=infra output -raw public_ip)
# Paths are relative: ssh would split a path with a space in it.
ssh_options=(-i "$key" -o IdentitiesOnly=yes -o UserKnownHostsFile=infra/known_hosts
  -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
on_server() {
  ssh "${ssh_options[@]}" "ubuntu@$host" "$@"
}
