# M7-T05 (B1): one private server for the demo, as approved in TECHNICAL_DESIGN
# O19-O20. The application listens on loopback only; the one way in is SSH with
# a key, from one address. See infra/README.md.
terraform {
  required_version = ">= 1.6"
  required_providers {
    # 6.23 or later reads the credentials of `aws login`.
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.23"
    }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { project = "entitlements-demo" }
  }
}

# The current Ubuntu 24.04 x64 image, as published by Canonical.
data "aws_ssm_parameter" "ubuntu" {
  name = "/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id"
}

data "aws_vpc" "default" {
  default = true
}

resource "aws_key_pair" "owner" {
  key_name_prefix = "entitlements-"
  public_key      = file(pathexpand(var.ssh_public_key_path))
}

resource "aws_security_group" "ssh_only" {
  name_prefix = "entitlements-"
  description = "SSH from one address; nothing else gets in"
  vpc_id      = data.aws_vpc.default.id
}

# The only inbound rule. Do not add another: the application has no sign-in.
resource "aws_vpc_security_group_ingress_rule" "ssh" {
  security_group_id = aws_security_group.ssh_only.id
  cidr_ipv4         = var.allowed_ssh_cidr
  from_port         = 22
  to_port           = 22
  ip_protocol       = "tcp"
}

# Outbound, to fetch Node.js and the locked packages.
resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.ssh_only.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

resource "aws_instance" "app" {
  ami                         = data.aws_ssm_parameter.ubuntu.insecure_value
  instance_type               = var.instance_type
  key_name                    = aws_key_pair.owner.key_name
  vpc_security_group_ids      = [aws_security_group.ssh_only.id]
  associate_public_ip_address = true
  user_data                   = file("${path.module}/cloud-init.sh")
  user_data_replace_on_change = true

  metadata_options {
    http_tokens = "required"
  }

  root_block_device {
    volume_size = 16
    volume_type = "gp3"
    encrypted   = true
  }

  # Neither a newer image nor a stopped server, which has no public address,
  # may replace the server and its database.
  lifecycle {
    ignore_changes = [ami, associate_public_ip_address]
  }
}

output "instance_id" {
  value = aws_instance.app.id
}

output "public_ip" {
  value = aws_instance.app.public_ip
}

output "security_group_id" {
  value = aws_security_group.ssh_only.id
}

output "region" {
  value = var.region
}
