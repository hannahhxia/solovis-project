// M7-T05 (B1): what the cloud server is allowed to be, held against its files.
// This reads them; it does not stand in for `infra/check.sh` on a real server.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const main = read('infra/main.tf');

describe('the optional cloud server', () => {
  it('lets in SSH from one chosen address and nothing else', () => {
    expect(main.match(/resource "aws_vpc_security_group_ingress_rule"/g)).toHaveLength(1);
    expect(main).not.toMatch(/^\s*ingress\s*[{=]/m);
    expect(main).not.toContain('aws_security_group_rule');
    const rule = main.slice(main.indexOf('"aws_vpc_security_group_ingress_rule"'));
    const body = rule.slice(0, rule.indexOf('\n}'));
    expect(body).toMatch(/cidr_ipv4\s+= var\.allowed_ssh_cidr\n/);
    expect(body).toMatch(/from_port\s+= 22\n/);
    expect(body).toMatch(/to_port\s+= 22\n/);
    expect(read('infra/variables.tf')).toContain('endswith(var.allowed_ssh_cidr, "/32")');
  });

  it('installs the Node.js version the project pins', () => {
    expect(read('infra/cloud-init.sh')).toContain(`version=${read('.nvmrc').trim()}\n`);
    expect(read('infra/cloud-init.sh')).toContain('sha256sum --check --strict');
    // The Ubuntu image lacks a library Node.js needs; found on the first real deploy.
    expect(read('infra/cloud-init.sh')).toContain(
      'install -y --no-install-recommends libatomic1\n',
    );
    expect(read('infra/deploy.sh')).toContain('version="v$(cat .nvmrc)"\n');
  });

  it('leaves the application on loopback, on the port the tunnel forwards', () => {
    const service = read('infra/entitlements.service');
    expect(service).toContain('Environment=ENTITLEMENTS_PORT=3100\n');
    expect(service).not.toContain('HOST');
    expect(read('infra/common.sh')).toContain('port=3100\n');
    expect(read('infra/tunnel.sh')).toContain('"127.0.0.1:$port:127.0.0.1:$port"');
  });
});
