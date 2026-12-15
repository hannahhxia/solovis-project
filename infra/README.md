# Optional: a private cloud server (B1)

One small AWS server running the demo, defined in [`main.tf`](main.tf). It is
**not public**: the only way in is SSH with your key, from one address, and you
use the application through a tunnel to your own computer. It has no sign-in, so
anyone holding the key can act as any admin. Synthetic data only.

## You need

- An AWS account. A new one can choose the **Free plan**, which draws on credits
  and closes instead of billing when they run out or after six months.
- [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
  2.32 or later, [Terraform](https://developer.hashicorp.com/terraform/install)
  1.6 or later, and SSH.
- This repository, with the version you want to run committed.

## From nothing to running

Run these from the repository root.

```bash
aws login
```

Make a key used for this server only:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/solovis-b1
```

Allow your current address, as AWS sees it:

```bash
export TF_VAR_allowed_ssh_cidr="$(curl -s https://checkip.amazonaws.com)/32"
```

```bash
terraform -chdir=infra init
```

Read the plan it shows before answering `yes`. This starts using credits.

```bash
terraform -chdir=infra apply
```

```bash
./infra/deploy.sh
```

```bash
./infra/check.sh
```

```bash
./infra/tunnel.sh
```

Then open <http://127.0.0.1:3100>. The walkthrough in the main
[README](../README.md) applies, with port 3100.

## Remove it

```bash
terraform -chdir=infra destroy
```

This deletes the server and its database. Do it when you are done: a server left
running keeps using credits.

## Notes

- **Your address changed:** run the `export` line again, then `apply`.
- **New code:** commit, then run `deploy.sh` again. The database is kept; if the
  new code refuses it, delete `/var/lib/entitlements/db.sqlite3` on the server
  (its edits and history go with it) and deploy again.
- **Another region or size:** set `TF_VAR_region` or `TF_VAR_instance_type`.
- **State:** Terraform keeps what it created in `infra/terraform.tfstate`, which is
  not committed. Keep it until you have destroyed the server.
- **First connection:** the server's SSH key is accepted on first use and checked
  afterwards (`infra/known_hosts`).
- **Outbound** traffic is open, to fetch Node.js and the packages in the lockfile.
  There are no backups, monitoring or updates: it is a demonstration.
