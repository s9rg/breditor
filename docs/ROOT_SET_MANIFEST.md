# Root-set manifest (relay protocol `rootSetManifestV1`)

Decided 2026-12-11 by the owner: shared multi-root membership is a
**relay-owned typed record**, not a document convention in a manifest room.
This is step 3 of the shared design in [Multiple roots](MULTIPLE_ROOTS.md#shared-collaboration-specified-deferred).

A shared multi-root set is one room per root. One room hosts the set's
manifest (`breditor/relay-root-set-manifest`, format version 1). The manifest
records which roots are live, their order, and each root's label and
attributes. It is durable room state in that room's ordered log, like the
version catalog, and is never part of any root's document or history.

## Authority

Every request is checked against the hosting room's current roles, never a
role cached by the client or named in a payload:

| Action | Needs |
| --- | --- |
| Enable the manifest (once, naming the set id) | the room owner |
| Read it, receive change pushes | any room member (reader or editor) |
| Apply an operation | an editor or the owner |

A role change takes effect on the next request. Replay re-checks each record
against the roles in force when it was appended.

## Operations and concurrency

The relay applies operations one at a time in log order, so every client
converges on the relay's state. Each operation is idempotent: repeating it, or
sending it after a concurrent change made it moot, appends nothing and answers
`applied: false` with the current manifest.

- `add {root, label?, attributes?, after?}`: make a root live directly after
  the live root `after`. With no `after` it goes first; if `after` is not live
  it goes last. Re-adding a detached root replaces its label and attributes.
  Adding a live root changes nothing.
- `remove {root, observed}`: detach a live root. `observed` is the root's
  `added` value as the client saw it. **Membership is add-wins**: if the root
  was removed and re-added since (a newer `added`), the remove does nothing.
- `move {root, after?}`: same placement rule as `add`; only live roots move.
  Concurrent moves are **last-writer-wins** by relay order.
- `setAttributes {root, label?, attributes}`: **last-writer-wins per field**.
  A present `label` replaces it, `null` clears it, and absent keeps it. Each
  attribute value replaces that key, `null` deletes it, and keys not named are
  kept. It applies to detached roots too.

Removed roots stay in `detached` with their metadata, and their rooms are
retained, as CKEditor keeps detached roots. An unknown root, an invalid id or
metadata, a move after itself, or a non-canonical `observed` is an invalid
request, and nothing is appended.

## Limits

| Limit | Value |
| --- | --- |
| Live roots | 64 (the local root-set limit) |
| Entries ever, live and detached | 256 |
| Metadata bytes: ids, labels, attribute keys and values, plus 24 per entry | 1 MiB |
| One serialized operation | 64 KiB |
| Root id and attribute key | `[A-Za-z][A-Za-z0-9_-]{0,63}` |
| Label | at most 256 bytes, no control characters |
| Attributes per root | 32 |
| Attribute value | at most 1024 bytes |

The metadata rules are the local root-set rules (`RichRootMeta`), so a manifest
always opens as a local root set. An operation that would exceed a limit is
refused before anything is appended.

## Wire protocol

A client offers the `rootSetManifestV1` capability in `authenticate`. The
`authenticated` reply then carries `rootSetManifest`: `null` when the room
hosts no manifest, else `{manifest, canEdit}`. Requests on the
`breditor/relay` V1 envelope:

- `{"kind":"rootSetManifestEnable","set":"report"}` (owner):
  `{"kind":"rootSetManifest","state":{manifest, canEdit}}`
- `{"kind":"rootSetManifestRead"}`: the same reply.
- `{"kind":"rootSetManifestApply","binding":…,"operation":{"kind":"add",…}}`:
  `{"kind":"rootSetManifestAdmission","admission":{"applied":…,"manifest":…}}`.
  `binding` is the descriptor's random lineage binding, so an operation meant
  for another manifest is refused.

After every applied change, activation or role grant in a room that hosts a
manifest, each subscribed socket
receives `{"kind":"rootSetManifestChanged","state":…}` with the whole manifest
(at most 1 MiB) and that principal's current `canEdit`. A manifest is
`{descriptor, revision, roots, detached}`. `revision` is the log sequence of
the last change, and each root is `{root, added, label?, attributes}`.

A socket that negotiated only `rootSetManifestV1` (with `writerTransportV2` when
the room needs it) and holds no writer lease receives no document `catchup`
pushes, so following a busy root room's manifest costs no document traffic.

Refusals use the closed relay codes: `permission_denied` for a role refusal and
`invalid_request` for limits, bindings, unknown roots and a missing capability.
Payloads never name a principal, writer or role, and such fields are refused.

## Browser client

`SharedRootSetManifestClient` (`@breditor/collaboration`) follows one hosted
manifest over its own socket:

```ts
const manifest = new SharedRootSetManifestClient({
  endpoint: hostingRoomSocketUrl,
  principal,
  getToken,
  writerTransport: "atomic-v2", // must match the hosting room
});
manifest.subscribe(() => mountRoots(manifest.state().manifest));
await manifest.add("sidebar", { label: "Sidebar" }); // after the last live root
await manifest.remove("sidebar"); // names the add this client saw
```

- `state()` returns `{status, manifest, canEdit, error}`. `manifest` is `null`
  until connected and while the room hosts none. Pushes keep it current.
- `enable(set)` (owner), `read()`, `apply(operation)`, and the helpers `add`,
  `remove`, `move` and `setAttributes` all send the current binding. Their
  result is `{applied, manifest}`.
- Every manifest received is validated strictly (`rootSetManifest()`): format,
  ids, label and attribute bounds, root counts, and no root both live and
  detached. A violation is a `protocol_error`.
- Transient losses reconnect with backoff, and a permission refusal stops with
  status `denied`. If a relay closes the authenticating handshake twice in a
  row, which is how an older relay answers the unknown capability, the client
  stops with status `unsupported` (`root_set_manifest_unsupported`) instead of
  guessing membership.
- The client owns no document, writer or history. The host mounts and unmounts
  each root's room from `state().manifest`, and `SharedRootSetHistory` keeps
  the common Undo order across those rooms.

## Durability, checkpoints and archives

- Log records: `enableRootSetManifestV1 {actor, binding, set}` and
  `applyRootSetManifestV1 {principal, operation}`. A record is synced before
  the reply and before any push.
- Materialized relay checkpoints carry the manifest (`rootSetManifest`, absent
  when none). Restore revalidates every bound, the live order against live
  membership, and each `added` against the log cut.
- Log rotation, backups and archives copy the log records and checkpoints, so
  the manifest travels with them.

## Compatibility

- **Older clients** never offer the capability. They see no manifest fields,
  receive no pushes, and edit each root's room as before.
- **A newer client and an older relay:** the older relay does not know the
  capability, so it closes the handshake without accepting it. The client must
  treat that as "manifest unsupported" (**refuse**) and never fall back to
  guessing membership.
- **An older relay opening a log or checkpoint that holds manifest records**
  refuses to open the room, because unknown record kinds and checkpoint fields
  are rejected. Membership is never silently dropped. Downgrading a room once
  its manifest is enabled is not supported.
- **Rooms without a manifest** produce byte-identical logs and checkpoints to
  before.

## Verification

- `experiments/relay/src/room/root_set_manifest/tests.rs`:
  - authority (owner, editor, reader, non-member, a revoked editor);
  - add-wins over a stale remove;
  - last-writer-wins moves, labels and attributes;
  - idempotent and moot operations append nothing;
  - every limit, refused before append;
  - 24 seeded random streams from three clients with stale views, checking the
    invariants after every operation, then replay and a checkpoint round trip;
  - a materialized checkpoint across log rotations that agrees with cold
    replay, and a tampered checkpoint that is refused.
- `experiments/relay/tests/document_server_api.rs`
  (`root_set_manifest_is_negotiated_role_checked_and_pushed_to_every_subscriber`):
  over real sockets, it checks capability negotiation, owner-only activation,
  pushes to every subscriber, editor apply, reader refusal, forged payload
  authority, limits, and durability across a server restart.
- `packages/breditor-editor/tests/shared_root_set_manifest.test.ts`: the client
  checks the requested capabilities and pushes, sends the binding and the
  observed add, and appends by default. It also covers a room without a
  manifest, the owner enabling one, strict manifest validation, reconnect after
  a loss, an older relay reported as `unsupported`, permission and capability
  refusals, and that only the manifest channel admits manifest pushes.
