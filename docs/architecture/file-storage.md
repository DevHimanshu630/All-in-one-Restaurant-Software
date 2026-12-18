# File storage

Uploaded files (today: menu item photos) are kept outside the database. The code never decides *where*; one setting does.

## Where files live

| `STORAGE_DRIVER` | Where | Use |
|---|---|---|
| `local` (default) | The folder `STORAGE_LOCAL_DIR` on the API's machine (`apps/api/storage`, ignored by Git) | Development, and a single server |
| `s3` | An S3 bucket, or any S3-compatible store: Amazon S3, Cloudflare R2, MinIO, Backblaze B2 | Staging and production |

Both are provided by the first-party `@nestjs/storage` package (`LocalDisk`, `S3Disk`). `src/storage/files.module.ts` is the only place that chooses between them.

## Moving to AWS or another host

No code changes. In the environment of the API:

1. `STORAGE_DRIVER=s3`, `STORAGE_S3_BUCKET=<bucket>`, `STORAGE_S3_REGION=<region>`.
2. Access keys in `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (or an instance role).
3. For R2 or MinIO also `STORAGE_S3_ENDPOINT`, and `STORAGE_S3_FORCE_PATH_STYLE=true` for MinIO.
4. `STORAGE_PUBLIC_URL=<address of the bucket or CDN>`, so browsers load photos straight from it.
5. Copy the existing `storage/tenants` folder into the bucket, keeping the same paths. The database stores paths, not addresses, so nothing else has to change.

Until `STORAGE_PUBLIC_URL` is set, the API serves the files itself at `/api/v1/files/<key>`.

## Keys

`tenants/<tenant id>/menu/<item id>/<24 random hex>-lg.webp` (and `-sm.webp`).

- The tenant id comes first, so one restaurant's files are together and apart from every other's.
- Every upload gets a new random key. An address therefore never changes its content, files can be cached forever, and replacing a photo never shows a stale one.
- The database stores the key without the size suffix (`menu_items.image_key`).

## Menu item photos

- Accepted: JPG, PNG or WebP, at most 5 MB, at least 200 px wide and tall.
- The file is **decoded** on the server (`sharp`); its name and declared type are not trusted. A file that is not a real image is refused, and so are SVG and GIF.
- Two sizes are kept, both re-encoded as WebP: up to 1200 px on the longer side, and a 320 px square. Re-encoding also removes location and camera details from the photo.
- Replace stores the new files first, points the item at them, then removes the old ones. Remove clears the item and deletes the files.
- Photos are public: a menu is meant to be seen by guests. Nothing private may be stored under a publicly served key; private files (for example licence documents, RMS-381) will need signed, expiring links, which the same package provides.
- Who may change a photo: the same people who may change the shared menu.
