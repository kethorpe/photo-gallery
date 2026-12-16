data "archive_file" "api" {
  type        = "zip"
  source_file = "${path.module}/../backend/dist/lambda.js"
  output_path = "${path.module}/build/lambda.zip"
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "api" {
  name               = "${var.project_name}-api"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "api_logs" {
  role       = aws_iam_role.api.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# The name is fixed text (not read from the resource) so the Lambda can know it without
# depending on the distribution, which itself depends on the Lambda through the API.
locals {
  distribution_param_name = "/${var.project_name}/distribution-id"
}

resource "aws_ssm_parameter" "distribution_id" {
  name  = local.distribution_param_name
  type  = "String"
  value = aws_cloudfront_distribution.gallery.id
}

data "aws_iam_policy_document" "api" {
  statement {
    sid       = "PhotoRecords"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"]
    resources = [aws_dynamodb_table.photos.arn]
  }

  statement {
    sid       = "Feed"
    actions   = ["dynamodb:Query"]
    resources = ["${aws_dynamodb_table.photos.arn}/index/gallery"]
  }

  statement {
    sid       = "PhotoFiles"
    actions   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.photos.arn}/*"]
  }

  # Without ListBucket, S3 answers a HEAD for a missing file with 403 instead of 404.
  statement {
    sid       = "ListForMissingFileAnswers"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.photos.arn]
  }

  statement {
    sid       = "ClearCdnCache"
    actions   = ["cloudfront:CreateInvalidation"]
    resources = [aws_cloudfront_distribution.gallery.arn]
  }

  statement {
    sid       = "FindDistribution"
    actions   = ["ssm:GetParameter"]
    resources = [aws_ssm_parameter.distribution_id.arn]
  }
}

resource "aws_iam_role_policy" "api" {
  name   = "gallery-access"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api.json
}

resource "aws_lambda_function" "api" {
  function_name    = "${var.project_name}-api"
  role             = aws_iam_role.api.arn
  runtime          = "nodejs20.x"
  handler          = "lambda.handler"
  filename         = data.archive_file.api.output_path
  source_code_hash = data.archive_file.api.output_base64sha256
  timeout          = 10
  memory_size      = 256

  environment {
    variables = {
      PHOTOS_TABLE         = aws_dynamodb_table.photos.name
      PHOTOS_BUCKET        = aws_s3_bucket.photos.bucket
      DISTRIBUTION_PARAM   = local.distribution_param_name
      BASE_PATH            = var.mount_path
      COGNITO_USER_POOL_ID = aws_cognito_user_pool.main.id
      COGNITO_CLIENT_ID    = aws_cognito_user_pool_client.web.id
    }
  }
}

resource "aws_apigatewayv2_api" "api" {
  name          = "${var.project_name}-api"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_integration" "api" {
  api_id                 = aws_apigatewayv2_api.api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.api.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "api" {
  api_id    = aws_apigatewayv2_api.api.id
  route_key = "ANY /api/{proxy+}"
  target    = "integrations/${aws_apigatewayv2_integration.api.id}"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.api.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit = 40
    throttling_rate_limit  = 20
  }
}

resource "aws_lambda_permission" "api_gateway" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.api.execution_arn}/*/*"
}
