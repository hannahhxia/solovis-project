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

The login lasts some hours. Run it again if a later command says it has expired.

Make a key used for this server only, and load it so that the scripts are not
stopped by its passphrase:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/solovis-b1
```

```bash
ssh-add ~/.ssh/solovis-b1
```

Allow your current address, as AWS sees it. This writes a local settings file,
which is not committed:

```bash
echo "allowed_ssh_cidr = \"$(curl -s https://checkip.amazonaws.com)/32\"" > infra/terraform.tfvars
```

To use another region, or another x86-64 type (not `t4g`, which is ARM), add
`region = "..."` or `instance_type = "..."` lines to that file now.

```bash
terraform -chdir=infra init
```

This writes `infra/.terraform.lock.hcl`, which pins the provider: commit it.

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

## When something changes or goes wrong

- **Your address changed:** run the `echo` line again (it replaces the file, so
  add back any other lines), then `apply`.
- **You stopped the server and started it again:** its address is new. Run
  `terraform -chdir=infra apply -refresh-only` before the scripts.
- **New code:** commit, then run `deploy.sh` again. The database is kept.
- **The new code refuses the database:** remove it, with its `-wal` and `-shm`
  files, and deploy again. Its edits and history go with it.

  ```bash
  ssh -i ~/.ssh/solovis-b1 -o UserKnownHostsFile=infra/known_hosts ubuntu@"$(terraform -chdir=infra output -raw public_ip)" 'sudo systemctl stop entitlements; rm -f /var/lib/entitlements/db.sqlite3*'
  ```

- **First boot failed** (`deploy.sh` says Node.js was not installed): make a new
  server.

  ```bash
  terraform -chdir=infra apply -replace=aws_instance.app
  ```

- **Editing `cloud-init.sh`,** even a comment, makes the next `apply` replace the
  server and its database.

## Notes

- **State:** Terraform keeps what it created in `infra/terraform.tfstate`, which is
  not committed. Keep it until you have destroyed the server.
- **First connection:** the server's SSH key is accepted on first use and checked
  afterwards (`infra/known_hosts`).
- **Outbound** traffic is open, to fetch Node.js and the packages in the lockfile.
  There are no backups, monitoring or updates: it is a demonstration.
