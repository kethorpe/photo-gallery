output "site_url" {
  description = "Where the gallery answers on its own."
  value       = var.domain_name != null ? "https://${var.domain_name}${var.mount_path}/" : "https://${aws_cloudfront_distribution.gallery.domain_name}${var.mount_path}/"
}

output "cloudfront_domain" {
  description = "Give this to the resume site's mounted_projects variable."
  value       = aws_cloudfront_distribution.gallery.domain_name
}

output "mount_path" {
  value = var.mount_path
}

output "site_bucket" {
  value = aws_s3_bucket.site.bucket
}

output "photos_bucket" {
  value = aws_s3_bucket.photos.bucket
}

output "distribution_id" {
  value = aws_cloudfront_distribution.gallery.id
}

output "user_pool_id" {
  value = aws_cognito_user_pool.main.id
}

output "user_pool_client_id" {
  value = aws_cognito_user_pool_client.web.id
}

output "table_name" {
  value = aws_dynamodb_table.photos.name
}

output "lambda_function_name" {
  value = aws_lambda_function.api.function_name
}
