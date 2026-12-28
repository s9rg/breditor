# Live image provider qualification

**Waived for V1 (owner decision 2026-12-27).** V1 ships these adapters without
a run against real accounts. The check below is optional.

The `advanced-images` feature is qualified everywhere except against real
provider accounts. The CKBox, CKFinder 3 and Uploadcare adapters have been
tested only with mocked services and routed pickers (see
`docs/IMAGE_URL_INSERTION.md` and `packages/breditor-editor/README.md`). This
page is the owner kit for the live check: set a few environment variables and
run one command.

The agent has not created any provider account, accepted any terms or used any
credential. The harness has been tested only against local fakes of the three
HTTP APIs (`scripts/qualify-live-image-providers.test.mjs`).

## The command

```sh
node scripts/qualify-live-image-providers.mjs --require-all
```

Run one provider with `node scripts/qualify-live-image-providers.mjs uploadcare`
(or `ckbox`, `ckfinder`). It takes under a minute and needs Node 22 and
`npm ci`. It does not need the Wasm build.

A provider without its variables is reported as `SKIPPED` with the names to
set. Exit codes: `0` every configured provider passed; `1` a provider failed;
`2` a provider was skipped under `--require-all`.

## Credentials

The harness reads credentials only from the process environment and from an
untracked file, `.env.live-providers` in the repository root (or
`--env-file <path>`). `.gitignore` already excludes `.env.*`. One `KEY=value`
per line:

```sh
# .env.live-providers  (never commit, never paste into chat)
CKBOX_ENVIRONMENT_ID=...
CKBOX_ACCESS_KEY=...
CKFINDER_CONNECTOR_URL=https://files.example.com/ckfinder/core/connector/php/connector.php
UPLOADCARE_PUBLIC_KEY=...
UPLOADCARE_SECRET_KEY=...
```

The report names variables, never values. Every configured secret is redacted
from the report before it is written. The CKBox token is signed or fetched in
memory and is not recorded.

## What each provider needs

### CKBox

- **Account:** a CKEditor Ecosystem account with CKBox (a trial or a paid
  plan). In the customer portal, note the CKBox environment ID and create an
  access key for that environment.
- **Category:** the harness uploads to the first asset category whose allowed
  extensions include both `png` and `gif`. Set `CKBOX_CATEGORY_ID` to choose
  one.
- **Variables (one of the two groups):**
  - `CKBOX_ENVIRONMENT_ID` + `CKBOX_ACCESS_KEY`. The harness signs a short-lived
    admin JWT locally (HS256, `aud` = environment id, `auth.ckbox.role` =
    `admin`), as a CKBox token endpoint does. No token server is needed.
  - or `CKBOX_TOKEN_URL`, an existing token endpoint that returns the JWT as
    plain text (optional `CKBOX_TOKEN_AUTHORIZATION` header value). The token
    needs a role that may delete assets.
- **Optional:** `CKBOX_SERVICE_ORIGIN` (default `https://api.ckbox.io`; use
  `https://api-eu.ckbox.io` for the EU region).

### CKFinder 3

- **Installation:** a CKFinder 3 connector (PHP, Java or ASP.NET) served over
  HTTPS. It must be licensed, or a trial installation if the owner accepts that
  (blocker AI-D1). The agent may not download or run the connector without
  approval.
- **Connector settings:** the `Images` resource type (or the one named in
  `CKFINDER_RESOURCE_TYPE`) must allow `png` and `gif` and have a public `baseUrl`
  over HTTPS. The connector's `authentication` must admit the harness. Either
  it returns `true` for this test installation, or you pass the session cookie
  of a signed-in browser as `CKFINDER_COOKIE` (for example `PHPSESSID=...`).
  CSRF protection may stay on; the harness sends the `ckCsrfToken` cookie and
  field.
- **Variables:** `CKFINDER_CONNECTOR_URL` (the full connector URL).
- **Optional:** `CKFINDER_RESOURCE_TYPE` (default `Images`), `CKFINDER_FOLDER`
  (default `/`), `CKFINDER_BASE_URL` (HTTPS base when the connector returns
  relative file URLs), `CKFINDER_COOKIE`.

### Uploadcare

- **Account:** an Uploadcare project. The free plan is enough. In the
  dashboard, under API keys, copy the public key and a secret key.
- **Variables:** `UPLOADCARE_PUBLIC_KEY` and `UPLOADCARE_SECRET_KEY`. The
  secret key is only used by the harness, which plays the host server. It reads
  the file info and deletes the test files. The editor never sees it.
- **Optional:** `UPLOADCARE_SIGNED_UPLOADS=1` if the project requires signed
  uploads. The harness then signs each upload with the secret key.
  `UPLOADCARE_CDN_BASE` (for example `https://abc123.ucarecd.net`) overrides
  the delivery host. By default it is taken from the file's `original_file_url`,
  which carries the project's `*.ucarecd.net` subdomain.

## What the harness does

For each configured provider it uploads two run-tagged test images:
`breditor-live-<run>.png` (64 × 32, generated) and `breditor-live-<run>.gif`
(the repository's three-frame 4 × 4 GIF, `tests/fixtures/gif/animated.gif`).

| Step | CKBox | CKFinder 3 | Uploadcare |
|---|---|---|---|
| auth | sign or fetch the JWT | `Init`, find the resource type | key pair |
| upload | `POST /assets` (`categoryId`, `file`) | `FileUpload` (`upload`, CSRF token) | Breditor's `createUploadcareAssetUploader` builds the multipart body; the harness adds the public key and posts it to `upload.uploadcare.com/base/` |
| browse | list the category, then `GET /assets/{id}` | `GetFiles`, then `GetFileUrl` (falls back to the resource type URL) | `GET /files/`, then file info (`is_image`, size, stored) |
| pick | `createCKBoxImagePicker`, fed the asset record as CKBox's `assets.onChoose` does | `createCKFinderImagePicker`, fed a `files:choose` event with the file's URL | `createUploadcareImagePicker`, fed a `done-click` with a cropped CDN URL |
| resolve | the chosen URL through `checkRichImageUrl` and `loadRichImageUrl`, then ordinary raster admission (the editor's Apply path). Redirects are refused, as in the editor. | same | the original and the `-/crop/32x16/0,0/` delivery |
| verify | the delivered bytes' SHA-256 equals the uploaded file's, and the admitted asset digest matches | same | same for the originals; the crop admits as a 32 × 16 PNG |
| delete | `DELETE /assets/{id}` | `DeleteFiles`, then `GetFiles` no longer lists the file | `DELETE /files/{uuid}/storage/` |

Cleanup runs even when an earlier step fails. Any test asset the harness could
not confirm deleted is printed as `LEFTOVER` and listed in the report; delete
it in the provider's dashboard. All test files are named `breditor-live-*`.

The report is `target/live-providers/report.json` (format
`breditor/live-image-provider-qualification`). Each step is `pass`, `fail` or
`skip`, with the delivery origin, MIME type, dimensions and SHA-256.

## Limits of this check

- **Vendor dialogs are not driven.** The CKBox dialog, the CKFinder widget and
  the Uploadcare File Uploader are not loaded. The harness feeds each picker
  adapter the selection payload in the documented shape, built from the real
  provider record. The adapters are callback mappers, so this checks the URLs
  and bytes they would hand the editor. It does not check the vendor UI. The
  routed browser scenarios in `experiments/editor-browser/gif-paths.spec.mjs`
  already cover the editor form around the pickers.
- **The upload, list and delete paths for CKBox are not in the public guides.**
  The harness uses `POST /assets`, `GET /assets` and `DELETE /assets/{id}` from
  the CKBox REST API reference. Only `GET /categories` is shown in the guides.
  A mismatch shows up as a failed step with its HTTP status.
- **Node has no image decoder.** Admission still checks the signature, header,
  size limits, the GIF frame walk and the SHA-256, but the final decode is a
  stand-in that reports the header size. Browser decoding of the same bytes is
  covered by the installed GIF and upload browser runs.

## After the run

Send the agent `target/live-providers/report.json`. It contains no credentials,
but check it before you share it. The agent archives the report under
`docs/archive/qualification/`, fixes any adapter failures, and updates the
`advanced-images` ledger row.
