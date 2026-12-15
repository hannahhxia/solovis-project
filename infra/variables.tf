variable "allowed_ssh_cidr" {
  description = "The one address that may connect by SSH, as a.b.c.d/32."
  type        = string
  validation {
    condition     = can(cidrhost(var.allowed_ssh_cidr, 0)) && endswith(var.allowed_ssh_cidr, "/32")
    error_message = "Give exactly one IPv4 address, ending in /32."
  }
}

variable "ssh_public_key_path" {
  description = "Public half of the key that may log in."
  type        = string
  default     = "~/.ssh/solovis-b1.pub"
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "instance_type" {
  description = "A type the AWS free plan covers."
  type        = string
  default     = "t3.small"
}
