# M7-T05: first deployment of the private cloud server (B1)

14 December 2026. AWS Free plan, `us-east-2`, `t3.small`, Ubuntu 24.04 x64.
Terraform 1.17.3, AWS provider 6.75.0. Addresses and account identifiers are
left out. Run by an agent on the owner's machine, with the owner's sign-in and at
their request.

| Step | Result |
| --- | --- |
| `terraform plan` | 5 to add: key pair, security group, one inbound rule (TCP 22 from one `/32`), one outbound rule, the instance |
| `terraform apply` | 5 added |
| `infra/deploy.sh` at `b34941d` | **Failed:** Node.js would not start, `libatomic.so.1` missing from the Ubuntu image |
| Fix `a9d1e5f`, `terraform apply` | Instance replaced (1 added, 1 destroyed), so first boot ran the committed script from a new image |
| `infra/deploy.sh` at `a9d1e5f` | Passed: built on the server, database initialized (seed `fffc6410…`), service running and ready |
| `infra/check.sh` | 8 of 8 PASS, below |
| Through the tunnel | The page loads; a save with nothing to change is accepted (`changed: false`); a save from another web origin is refused with 403 |

```text
PASS  SSH reaches the server
PASS  the server has this one security group
PASS  the only inbound rule is SSH from one address
PASS  no web port answers from outside
PASS  the application listens on loopback only
PASS  the tunnel is open
PASS  a check is answered through the tunnel
PASS  a request naming another host is refused (403)
```

Differences from `infra/README.md`: the SSH key was made without a passphrase (a
throwaway key for this server), so `ssh-add` was not needed, and a saved plan was
applied instead of answering `yes`.

Not done: `terraform destroy` (teardown), and a second run from a clean checkout.
