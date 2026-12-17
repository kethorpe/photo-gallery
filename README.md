# Photo gallery

A Flickr/VSCO-style gallery for one person's photographs. Anyone can browse. Only the owner can upload or delete. Same stack as the resume site: React + TypeScript, Express on Lambda, Cognito, DynamoDB, S3, CloudFront, all in Terraform.

```
frontend/    Vite + React + TS (served under /projects/flickr/)
backend/     Express + TS. Runs locally with tsx, deploys as one Lambda
terraform/   2 S3 buckets, CloudFront, API Gateway + Lambda, Cognito, DynamoDB
scripts/     deploy.sh builds and ships everything
```

## How it works

**Viewing.** `GET /api/photos?cursor=…` returns 24 photos at a time, newest first, from a DynamoDB index that only contains finished uploads. The page shows them in justified rows (every row exactly as wide as the screen, photos keep their shape). Each tile shows a ~500-byte blurred placeholder instantly, then fades in the 720px thumbnail. When you scroll within about 1,400px of the bottom, the next page loads. Rows never re-flow when a page is added, so nothing jumps. Clicking a photo opens a 2048px version with arrow-key navigation.

**Uploading** (owner only). The browser does the heavy work, so the Lambda never touches image bytes:

1. The browser resizes a 2048px display copy, a 720px thumbnail and a tiny placeholder on a canvas. This also strips EXIF/GPS from everything public.
2. `POST /api/photos/upload-requests` sends only metadata. The API creates a pending record and returns three presigned S3 `PUT` URLs. Size and content type are signed into each URL, so S3 rejects anything else.
3. The browser `PUT`s the three files straight to S3.
4. `POST /api/photos/:id/complete`. The API checks all three files exist at the declared sizes, then publishes the photo. Until then it's invisible. Pending records expire after 24 hours.

**Privacy.** The untouched original is stored under `originals/` and the CDN is not allowed to read that prefix. Only the resized copies under `photos/` are public.

**Who can write.** Cognito self sign-up is off, and the API also requires the `owner` group in the token. Both locks must be bypassed to upload.

**One address.** CloudFront serves the app (S3), `/photos/*` (S3) and `/api/*` (API Gateway) from a single hostname, so there's no CORS on the API. A small CloudFront function removes `/projects/flickr` from the path, so the same distribution works at its own address and when the resume site forwards `/projects/flickr/*` to it. The cache behaviors in `terraform/cdn.tf` are written with the prefix (`/projects/flickr/api/*`, not `/api/*`) because CloudFront chooses a behavior from the path the browser sent, before that function runs.

## Deploy

Needs Node 20+, Terraform 1.5+, AWS CLI, and credentials. Create `terraform/terraform.tfvars` (gitignored):

```hcl
aws_profile      = "personal"
expected_account = "123456789012"
owner_email      = "you@example.com"

# Origins allowed to upload from the browser. Include the site that hosts the page.
extra_cors_origins = ["https://tedthorpe.com", "http://localhost:5173"]

# Optional standalone address. Skip it to use the CloudFront hostname.
# domain_name      = "flickr.tedthorpe.com"
# hosted_zone_name = "tedthorpe.com"
```

Then:

```bash
./scripts/deploy.sh
```

AWS emails a temporary password to `owner_email`. Open the gallery, choose **Owner sign in**, enter it, and pick a permanent password. Use **Upload** to add photos.

The script prints the **CloudFront domain**. To serve the gallery at `tedthorpe.com/projects/flickr`, put it in the resume site's `terraform.tfvars` (see that repo's README):

```hcl
mounted_projects = {
  flickr = { path = "/projects/flickr", origin_domain = "d1234abcd.cloudfront.net" }
}
```

Order matters on a first deploy: gallery first (to get the domain), then resume. Your `tedthorpe.com` origin must be in `extra_cors_origins` or uploads from `tedthorpe.com/projects/flickr` will be blocked by S3.

## Local development

```bash
# API: no AWS needed. Photos stay in memory and ./.local-data, and "presigned" URLs point at this server.
cd backend && cp .env.example .env && npm install && npm run dev      # :3001

# App
cd frontend && npm install && npm run dev     # http://localhost:5173/projects/flickr/
```

Browsing works immediately. Uploading needs a real owner sign-in: deploy once, then put `COGNITO_*` in `backend/.env` and `VITE_COGNITO_*` in `frontend/.env.local` (values from `terraform output`).

## Limits and notes

- **Abandoned uploads leave files behind.** If an upload is requested but never completed (closed tab, lost connection), its DynamoDB record expires after a day but the S3 files stay. They're invisible. Delete stray ones in the console under `originals/` and `photos/` if you care.
- **Deleting is permanent** and clears the CDN cache for that photo. Browsers that already cached it may keep a copy until they reload.
- **iPhone photos** picked from the Photos app usually arrive as JPEG. A raw HEIC file is rejected with a message.
- **Mounted behind another CloudFront**, image bytes pass through two distributions and are billed on both. At personal-gallery volume that's cents. The alternative is pointing the resume distribution straight at these buckets, which couples the two projects' state.
- **Same origin as the resume site** when mounted, so both share browser storage for `tedthorpe.com`. Keep the resume site free of injected HTML.
- Terraform here was written without being run against AWS. Read the plan before applying.
