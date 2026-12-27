# Insert an image from a URL

Status: opt-in, local and shared editors. No grammar change: the document stores
an ordinary image node with a host asset reference.

An editor can insert an image from a web address only after the host sets a
**remote-load policy**. With no policy the toolbar control does not appear, the
slash item is not offered, and `insertImageFromUrl` refuses with
`breditor_rich.image_url.policy`.

## The policy

There is one policy mode, `"fetch"`. Your loader fetches the bytes. The editor
checks the bytes, then stores them through your existing asset store, the same
path used for pasted and dropped image files. The document keeps the asset
reference, such as `sha256:…`, **never the remote URL**. The image then renders
through your `resolveAsset` like any other asset, so viewers never contact the
remote host. The editor does not set `referrerpolicy` or `loading` on the
`<img>` itself. If your `resolveAsset` returns remote `https:` URLs, the CSP
note below applies.

```ts
import {openLocalEditor} from "@breditor/editor";
import {RichAssetStore} from "@breditor/experimental-rich-content";

const store = await RichAssetStore.open("my-assets");
const editor = await openLocalEditor({
  host, richLanguage: 4,
  resolveAsset: binding => store.resolve(binding.asset),
  imageUrl: {
    store,
    policy: {
      mode: "fetch",
      // Gets the canonical https: URL. Anything other than `true` refuses it.
      allowUrl: url => new URL(url).hostname.endsWith(".images.example.com"),
      // Your network: timeout, authentication, size limits. `redirect` is "error".
      async load({url, redirect, signal}) {
        const response = await fetch(url,
          {redirect, credentials: "omit", signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)])});
        if (!response.ok) throw Error("load failed");
        return {url: response.url, blob: await response.blob()};   // the real final URL
      },
      limits: {maxFileBytes: 5 * 1024 * 1024},   // may only tighten the asset defaults
      ipLiterals: [],                           // exact IP hosts you allow, e.g. "203.0.113.7"
    },
  },
});
```

A direct `fetch` needs CORS from the image host. Many hosts route the request
through their own server instead, so that it can resolve DNS and refuse private
addresses. A proxy must refuse redirects itself and report the URL it actually
fetched. The editor compares that URL with the approved one, and refuses the
image as `redirect` if they differ. The `allowUrl` and `ipLiterals` checks look
at the URL text only. They cannot see where a host name resolves, so
server-side DNS protection is still your job.

Shared sessions take the same `imageUrl` option in `openSharedEditor`. There,
`store` is the room's `SharedAssetStore`, the same store used for `onFiles`.

`mode: "reference"` (keeping the remote `https:` URL in the document and loading
it lazily with `no-referrer`) is **not offered**. The frozen V4 image grammar
stores only an opaque asset identity: ASCII letters, digits and `._:-`, at most
128 bytes. A URL is not a valid asset identity. Supporting references needs a
new rich language. Passing any mode other than `"fetch"` is a `TypeError` when
the editor opens.

## What is refused

Every refusal is a `RichImageUrlError` with a `reason`, a stable
`code` (`breditor_rich.image_url.<reason>`), and a catalog string shown in the
status line.

| Reason | When | Catalog key |
|---|---|---|
| `policy` | no `imageUrl` policy configured | `imageUrlRefusedPolicy` |
| `url` | empty, over 2048 characters, whitespace, relative, unparsable or with a `#fragment` | `imageUrlRefusedUrl` |
| `scheme` | any scheme but `https:`, including `http:`, `data:`, `blob:` and `javascript:` | `imageUrlRefusedScheme` |
| `credentials` | `user@` or `user:password@` in the URL | `imageUrlRefusedCredentials` |
| `ip_literal` | an IPv4 or `[IPv6]` host (after URL normalization, so `0x7f.1` counts) not listed in `ipLiterals` | `imageUrlRefusedIpLiteral` |
| `host` | `allowUrl` returned anything but `true`, or threw | `imageUrlRefusedHost` |
| `load` | the loader threw or rejected, or returned no `Blob` | `imageUrlRefusedLoad` |
| `redirect` | the returned `url` differs from the approved URL | `imageUrlRefusedRedirect` |
| `type` | the declared type is missing or not PNG, JPEG, GIF or WebP, or the byte signature does not match it | `imageUrlRefusedType` |
| `size` | empty, or over `limits.maxFileBytes` (checked before decoding) | `imageUrlRefusedSize` |
| `raster` | the asset store refused the bytes (decode, dimension or GIF frame budget, or storage quota) | `imageUrlRefusedRaster` |
| `alt` | neither a nonblank description (at most 4096 UTF-8 bytes) nor decorative | `imageUrlRefusedAlt` |
| `read_only` | the editor is read-only, or its editing policy changed during the load | `imageUrlRefusedReadOnly` |
| `stale` | the insertion point's anchor block was deleted or moved out (local or remote) before the image was ready; or, shared, `revision` was already old when called | `imageUrlRefusedStale` |
| `busy` | the form already has a load in flight | `imageUrlRefusedBusy` |

### GIF

GIF (`GIF87a` and `GIF89a`) is admitted like PNG, JPEG and WebP, through the
same raster admission (`admitRaster`) every image path uses: URL insertion,
the provider pickers, file selection, paste and drop, HTTP and Uploadcare
uploads, DOCX import hosts and shared relay rooms. The asset store keeps the
original bytes, so an animation stays animated, and its intrinsic size is the
logical screen size. Before the browser decodes the first frame, admission walks
every block and decodes every frame's image data. It refuses a GIF when:

- any frame is truncated, has invalid image data, yields fewer pixels than its
  rectangle, has no colour table, or lies outside the logical screen, or the
  trailer is missing (`raster`);
- the logical screen exceeds the ordinary width, height or decoded-pixel limit
  (`raster`);
- it has more than 500 frames (`MAX_GIF_FRAMES`) (`raster`);
- its frames composite more than four times the decoded-pixel limit, that is
  frames × logical screen area over 128,000,000 pixels with the default limits
  (`GIF_DECODED_PIXEL_FACTOR`) (`raster`).

Encoded bytes over `limits.maxFileBytes` are refused as `size`, as for other
rasters. The relay applies the same frame walk and budgets, followed by a full
native decode of every frame, before it stores a shared room's GIF.

GIF is never re-encoded. `resizeRichRaster` returns no renditions for a GIF,
and `prepareRichRasterRendition` returns the verified original with reason
`no-rendition` without loading any candidate. The HTTP upload adapter
validates any renditions the service returns for a GIF as usual, then records
none, so published output uses the original.

Cancellation through the request `signal`, or by disposing the editor while the
form's load is in flight, rejects with an `AbortError`, never a refusal. A late
loader result is observed and dropped.

## The form

When a policy is configured, the standard toolbar of `openLocalEditor` and
`openSharedEditor` gains an **Image from URL** control (id `image-url`). It is a
panel control built from the ordinary toolbar field widgets:

- **Image address**: a text field with a 2048-character limit.
- **Image description**: *Describe the image* or *Decorative (no description)*.
- **Alternative text**: required when described, disabled when decorative.

Submitting checks the policy, the URL and the alternative text right away. A
refusal keeps the form open with its values. After that, the load runs in the
background and the status line says *Loading image…*, then *Image inserted.* or
the localized refusal. Shared editors expose this feedback in its own live
status, so peer updates can continue while the image loads. Failures also reach
`onError`. Localize the labels with
`ui.controls["image-url"]` and the messages with the `imageUrl*` keys in
`ui.strings`.

The standard slash menus (`createRichSlashCommands`, `createSharedSlashCommands`)
include an **Image from URL** item (`image-url`) whenever the toolbar has the
control. Choosing it removes the typed trigger and opens the form with focus in
the address field. The form's own submission is the insertion. Removing the
trigger is its own Undo step. Hosts can also call `editor.openImageUrlForm()`.

### Choose an image from a provider

Set `imageUrl.picker` to show **Choose image** in the same form. The picker
fills the address for review and can supply alternative text. Apply checks the
address against the current policy, loads the bytes, and creates the ordinary
asset-backed image. Closing the form or disposing the editor cancels an open
picker and ignores its late result.

The editor exports three adapters. Load and configure the provider with the
host's project and credentials, and pass its adapter as `imageUrl.picker`.

- **CKBox**. Use `createCKBoxImagePicker({ mount })`. In `mount(configuration)`,
  pass the supplied dialog and asset callbacks into `CKBox.mount` with the
  host's token setup and return the SDK's unmount handle. Configure allowable
  image extensions and a single selection. The adapter reads the chosen
  asset's original URL. [CKBox asset selection](https://ckeditor.com/docs/ckbox/latest/examples/choosing-files.html)
- **CKFinder 3**. Use `createCKFinderImagePicker({ mount, baseUrl })`. Mount
  the SDK widget in a host container with the supplied configuration, wire the
  container's dismissal to the second `mount` argument, and return a disposer.
  The adapter accepts the original file or the chosen resized image. Supply
  the connector's HTTPS base when it returns relative URLs.
  [CKFinder modal events](https://ckeditor.com/docs/ckfinder/demo/ckfinder3/samples/modals.html)
- **Uploadcare**. Use `createUploadcareImagePicker({ context, open, close })`
  with the regular uploader's context provider. Configure one image and any
  desired crop controls on the uploader. Open its regular modal in `open`
  and close it from `close` when cancelled. The adapter takes the image's
  final CDN address from Done, including the crop and any query string.
  [Uploadcare file uploader events](https://uploadcare.com/docs/file-uploader/events/)

Configure the existing policy for the intended delivery origins. The loader
needs to return an admitted PNG, JPEG, GIF or WebP response from the exact approved
address, including for cropped deliveries. For a custom picker, implement
`ImageUrlPicker` as a function from an abort signal to a promise for
`{url, alt?}` or `null` on dismissal.

These adapters have been tested against mocked services only (the live check
is waived for V1). To check them
against real CKBox, CKFinder 3 and Uploadcare accounts, see
[Live image provider qualification](LIVE_IMAGE_PROVIDER_QUALIFICATION.md).

## One command, one Undo step

The insertion intent is the **position's retained block identities**, captured
when the form is submitted. It is the same `{parent, before}` block ids as image
file insertion, not a revision. Loading and storing hold nothing. Typing goes on,
and remote publications keep arriving while the image loads. When the bytes are
stored, the editor checks the anchor again in the current document. `before`
must still exist and still be a direct child of `parent`, and a block `parent`
must still exist. Then it runs one command guarded at the *current* revision:

- **Local:** `editor.insertImageFromUrl({url, alt}, position)` runs exactly one
  `insertBlocks` command, which is one Undo step. Rust checks the position again
  as part of the same command.
- **Shared:** `session.insertImageFromUrl({url, alt}, position, revision?)`
  publishes one guarded `insert_blocks` batch, which is one Undo step, from a
  synchronous dispatch at the current revision. Nothing can publish between
  that check and the dispatch, so no remote hold is needed. `revision`, when
  given, is the revision the position was read from. An intent that is already
  stale when called is refused before loading. No new replicated command is
  added.

If the anchor block was deleted or moved out during the load, by this user or a
remote peer, the insertion is refused as `stale` and nothing is published.
Edits anywhere else do not affect it.

Bytes already stored are never deleted by a later refusal. They stay
exportable like any other admitted asset, and the existing asset reconciliation
handles them.

## Lower-level API

All of these are exported from `@breditor/experimental-rich-content`:

- `checkRichImageUrlPolicy(policy)`: validate a policy once.
- `checkRichImageUrl(url, policy)`: returns the canonical URL, or throws a refusal.
- `loadRichImageUrl(url, policy, signal?)`: returns the verified `Blob`.
- `insertImageFromUrl(editor, store, policy, request, position)`.
- `richImageUrlAnchorHolds(documentJson, parent, before)`: the anchor check.
- `richLocalImageUrlControl(...)`, `richImageUrlControlSpec(...)`: build the
  control for your own toolbar.

`@breditor/collaboration` exports `insertSharedImageFromUrl` and
`sharedImageUrlControl`.

### Pasting an OS image over a selected image

Copy keeps writing Breditor JSON and HTML only (no `image/png`), like other
editors. On paste, one image file (a file from the OS, or a bare `image/png`
clipboard item; a browser's "Copy image" also writes HTML, and the file wins
here) while a whole image is selected calls the editor option `onImageFile`:
`(file, image, revision)` locally, `(file, block, revision)` shared. Hosts
answer with `replaceImageFile(editor, store, file, image)` or
`replaceSharedImageFile(core, store, file, block, revision)`, which admit the
file through the same asset store and policy as insertion and run
`replaceImage`/`replace_image`: one Undo step that keeps the alt text, size
and caption. Without `onImageFile`, with several files, or for a drop, the file
is inserted through `onFiles` as before.

## Content Security Policy

Your loader fetches the image, so the image origins (or your proxy) go in
`connect-src`, not `img-src`. The inserted image is shown from the local asset
store through `blob:`, which the [recommended policy](CONTENT_SECURITY_POLICY.md)
already allows.

## Tests

- `packages/breditor-editor/tests/image_url_insertion.test.ts` (jsdom) covers:
  - policy and URL refusals, loader verification and localization;
  - local and shared insertion as one command at the current revision;
  - typing and remote publications during the load still insert;
  - a deleted anchor is refused as `stale` with nothing published;
  - the form and the slash items.
- `experiments/rich-browser/image-url-insert.spec.mjs` runs the local workflow in
  a real browser against the Rust/Wasm owner, with a routed HTTPS image. It checks:
  - one Undo step, and that the asset reference is stored rather than the URL;
  - text typed while a held load is pending is kept, and the image is still its own single Undo step;
  - that a refused URL makes no network request.
- `experiments/editor-browser/shared-structural-v2.spec.mjs` runs the installed
  shared-editor workflow in Chromium, Firefox and WebKit. The image load stays
  announced during a peer edit. Both peers reopen their exact IndexedDB
  checkpoints and render the original PNG bytes after Redo.
