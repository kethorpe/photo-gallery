terraform {
  required_version = ">= 1.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.60"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
  }
}

provider "aws" {
  region  = var.aws_region
  profile = var.aws_profile
}

data "aws_caller_identity" "current" {}

# Stops an apply if terraform.tfvars names an account and the credentials
# resolve to a different one (for example a work profile).
resource "terraform_data" "guards" {
  lifecycle {
    precondition {
      condition     = data.aws_caller_identity.current.account_id == var.expected_account
      error_message = "Refusing to apply: authenticated account is ${data.aws_caller_identity.current.account_id}, expected ${var.expected_account}."
    }
    precondition {
      condition     = (var.domain_name == null) == (var.hosted_zone_name == null)
      error_message = "Set domain_name and hosted_zone_name together, or leave both null."
    }
    precondition {
      condition     = var.domain_name == null || var.aws_region == "us-east-1"
      error_message = "A custom domain needs aws_region = \"us-east-1\" because CloudFront certificates must live there."
    }
  }
}
