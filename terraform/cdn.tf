resource "aws_cloudfront_origin_access_control" "s3" {
  name                              = "${var.project_name}-s3"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

# The public feed is the same for everyone, so cache it briefly at the edge. Each page is
# cached separately by its query string (limit and cursor).
resource "aws_cloudfront_cache_policy" "feed" {
  name        = "${var.project_name}-feed"
  min_ttl     = 0
  default_ttl = 30
  max_ttl     = 60

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = true
    enable_accept_encoding_brotli = true

    cookies_config {
      cookie_behavior = "none"
    }
    headers_config {
      header_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "all"
    }
  }
}

# Lets the same distribution answer at its own root and under the mount path. A request for
# /projects/flickr/api/photos becomes /api/photos, so another site can forward its whole
# /projects/flickr/* path here without rewriting anything.
resource "aws_cloudfront_function" "strip_mount" {
  name    = "${var.project_name}-strip-mount"
  runtime = "cloudfront-js-2.0"
  publish = true
  comment = "Remove ${var.mount_path} from the request path"

  code = <<-EOT
    function handler(event) {
      var request = event.request;
      var prefix = "${var.mount_path}";
      var uri = request.uri;
      if (uri === prefix || uri.indexOf(prefix + "/") === 0) {
        uri = uri.substring(prefix.length) || "/";
      }
      // Don't rely on default_root_object for a rewritten URI: ask for the file directly.
      if (uri === "/") {
        uri = "/index.html";
      }
      request.uri = uri;
      return request;
    }
  EOT
}

resource "aws_cloudfront_distribution" "gallery" {
  enabled             = true
  default_root_object = "index.html"
  price_class         = "PriceClass_100"
  comment             = "${var.project_name} gallery"

  origin {
    origin_id                = "site"
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.s3.id
  }

  origin {
    origin_id                = "photos"
    domain_name              = aws_s3_bucket.photos.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.s3.id
  }

  origin {
    origin_id   = "api"
    domain_name = replace(aws_apigatewayv2_api.api.api_endpoint, "https://", "")

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  # The app itself
  default_cache_behavior {
    target_origin_id       = "site"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.strip_mount.arn
    }
  }

  # Photo files. Each variant is immutable, so they cache for a year.
  #
  # Every path_pattern below includes the mount path. CloudFront picks a behavior from the
  # path the viewer sent, BEFORE the strip_mount function rewrites it, so a pattern such as
  # "/api/*" would never match "/projects/flickr/api/..." and the request would fall through
  # to the default behavior (GET/HEAD only, S3), which answers POST with a 403.
  ordered_cache_behavior {
    path_pattern           = "${var.mount_path}/photos/*"
    target_origin_id       = "photos"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = false
    cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.strip_mount.arn
    }
  }

  # The public feed (exactly <mount>/api/photos). Cached for 30 seconds.
  ordered_cache_behavior {
    path_pattern           = "${var.mount_path}/api/photos"
    target_origin_id       = "api"
    viewer_protocol_policy = "https-only"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = aws_cloudfront_cache_policy.feed.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.strip_mount.arn
    }
  }

  # Everything else on the API (uploads, deletes). Never cached.
  ordered_cache_behavior {
    path_pattern             = "${var.mount_path}/api/*"
    target_origin_id         = "api"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.strip_mount.arn
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  aliases = var.domain_name == null ? [] : [var.domain_name]

  viewer_certificate {
    cloudfront_default_certificate = var.domain_name == null
    acm_certificate_arn            = var.domain_name == null ? null : aws_acm_certificate_validation.site[0].certificate_arn
    ssl_support_method             = var.domain_name == null ? null : "sni-only"
    minimum_protocol_version       = var.domain_name == null ? null : "TLSv1.2_2021"
  }
}
