variable "aws_region" {
  description = "Region for the API, database and user pool. (CloudFront is global.)"
  type        = string
  default     = "us-east-1"
}

variable "aws_profile" {
  description = "Optional named AWS profile. Leave null to use the default credential chain."
  type        = string
  default     = null
}

variable "expected_account" {
  description = "Apply refuses to run unless the caller is this AWS account. Set this to your personal account id."
  type        = string
}

variable "project_name" {
  description = "Prefix for resource names."
  type        = string
  default     = "photo-gallery"
}

variable "owner_email" {
  description = "The one person who can upload. AWS emails a temporary password here when the account is created."
  type        = string
}

variable "mount_path" {
  description = "Path the gallery is served under when mounted on another site, for example the resume site. The CDN accepts requests with or without this prefix."
  type        = string
  default     = "/projects/flickr"

  validation {
    condition     = can(regex("^/[a-z0-9-]+(/[a-z0-9-]+)*$", var.mount_path))
    error_message = "mount_path must look like /projects/flickr (lowercase, no trailing slash)."
  }
}

variable "extra_cors_origins" {
  description = "Origins allowed to upload photos straight to S3 from the browser. Include the site that hosts the gallery page (for example https://tedthorpe.com). The gallery's own CloudFront and custom domain are added automatically."
  type        = list(string)
  default     = ["http://localhost:5173"]
}

variable "domain_name" {
  description = "Optional standalone domain for the gallery, for example flickr.tedthorpe.com. Leave null to use the CloudFront hostname."
  type        = string
  default     = null
}

variable "hosted_zone_name" {
  description = "Route 53 hosted zone that contains domain_name, for example tedthorpe.com."
  type        = string
  default     = null
}
