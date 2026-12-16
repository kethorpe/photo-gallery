resource "aws_dynamodb_table" "photos" {
  name         = "${var.project_name}-photos"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "listPk"
    type = "S"
  }

  attribute {
    name = "listSk"
    type = "S"
  }

  # Sparse index behind the endless scroll. Only photos that finished uploading carry
  # listPk/listSk, so unfinished uploads never appear and the feed is a cheap Query,
  # newest first, one page at a time.
  global_secondary_index {
    name            = "gallery"
    hash_key        = "listPk"
    range_key       = "listSk"
    projection_type = "ALL"
  }

  # Upload requests that never complete expire after a day.
  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }
}
