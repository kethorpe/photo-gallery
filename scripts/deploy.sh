#!/usr/bin/env bash
# Builds and deploys the gallery. Run from anywhere: ./scripts/deploy.sh
# Requires: node 20+, terraform, aws CLI, and terraform/terraform.tfvars (see README).
# Set AUTO_APPROVE=1 to skip the terraform confirmation prompt.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
tf_out() { terraform -chdir="$ROOT/terraform" output -raw "$1"; }

# Terraform and the AWS CLI must both use the profile named in terraform.tfvars.
# That file is gitignored. Without it this script refuses to run, so a default
# work profile cannot be picked up by accident.
TFVARS="$ROOT/terraform/terraform.tfvars"
if [[ ! -f "$TFVARS" ]]; then
  echo "Refusing to deploy: create terraform/terraform.tfvars (owner_email and aws_profile at minimum)." >&2
  exit 1
fi
PROFILE="$(awk -F'"' '/^[[:space:]]*aws_profile[[:space:]]*=/{print $2; exit}' "$TFVARS")"
EXPECTED="$(awk -F'"' '/^[[:space:]]*expected_account[[:space:]]*=/{print $2; exit}' "$TFVARS")"
if [[ -z "$PROFILE" ]]; then
  echo "Refusing to deploy: set aws_profile in terraform/terraform.tfvars." >&2
  exit 1
fi
if [[ -z "$EXPECTED" ]]; then
  echo "Refusing to deploy: set expected_account in terraform/terraform.tfvars to your personal account id." >&2
  exit 1
fi
export AWS_PROFILE="$PROFILE"
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
echo "==> AWS profile: $AWS_PROFILE"
echo "==> Account:     $ACCOUNT"
echo "==> Identity:    $(aws sts get-caller-identity --query Arn --output text)"
if [[ "$ACCOUNT" != "$EXPECTED" ]]; then
  echo "Refusing to deploy: account $ACCOUNT does not match expected_account $EXPECTED." >&2
  exit 1
fi

echo "==> Building API"
(cd "$ROOT/backend" && npm install && npm run build)

echo "==> Applying Terraform"
APPLY_ARGS=(-input=false)
[[ "${AUTO_APPROVE:-}" == "1" ]] && APPLY_ARGS+=(-auto-approve)
terraform -chdir="$ROOT/terraform" init -input=false
terraform -chdir="$ROOT/terraform" apply "${APPLY_ARGS[@]}"

echo "==> Building site"
(
  cd "$ROOT/frontend"
  npm install
  VITE_COGNITO_USER_POOL_ID="$(tf_out user_pool_id)" \
  VITE_COGNITO_CLIENT_ID="$(tf_out user_pool_client_id)" \
  npm run build
)

echo "==> Uploading site"
BUCKET="$(tf_out site_bucket)"
# Hashed assets never change, so they cache for a year. index.html must always be re-checked.
aws s3 sync "$ROOT/frontend/dist" "s3://$BUCKET" --delete --exclude index.html \
  --cache-control "public,max-age=31536000,immutable"
aws s3 cp "$ROOT/frontend/dist/index.html" "s3://$BUCKET/index.html" --cache-control "no-cache"
aws cloudfront create-invalidation --distribution-id "$(tf_out distribution_id)" --paths "/*" > /dev/null

echo
echo "Gallery:             $(tf_out site_url)"
echo "CloudFront domain:   $(tf_out cloudfront_domain)   (use this to mount it on another site)"
