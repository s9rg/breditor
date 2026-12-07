# Independent native comment generations

`ReviewSession` has an explicitly selected native history family for retaining
comments across independent generation boundaries. A seal preserves original
events, actor counters, native prefix digests, author-local Undo/Redo and every
retained anchor. It does not replace discussions with their visible projection,
clear history or change accepted document content.

The native implementation and normal application Wasm pass the
[functional qualification](archive/qualification/2026-10-20-native-review-generations.json),
including fresh offline public archives. The subsequent
[SDK/storage qualification](archive/qualification/2026-10-21-independent-history-storage.json)
adds an explicit facade and separate atomic client store. The
[native server checkpoint](SERVER_NATIVE_HISTORY_GENERATIONS.md) adds explicit
comment retention with a permanently read-only server observer. Relay negotiation,
physical log generations and participant/room integration remain work. The original review
checkpoint and event-frame meanings and defaults stay unchanged.

## Select and seal explicitly

Call `enable_segmented_history_guarded` with the actual current review
observation, an original-root generation ID and a distinct active generation ID.
The current policy must permit authoring. The boundary retains the exact
canonical original `breditor/review-session` checkpoint as its immutable root.
It authors no event, changes no actor/principal/document binding and invalidates
the old observation only after complete native admission succeeds.

After admitting native inputs, `seal_history_generation_guarded` closes the
nonempty active suffix and starts a lifetime-distinct empty generation. Original
actions, peer contributions and visibility events keep their native identities.
The new boundary does not create a document action or a review Undo item.
Empty seals, stale observations, reused/malformed IDs and capacity failures
refuse without changing the live owner.

Currently read-only owners with a zero authored prefix use the separately named
`enable_observer_segmented_history_guarded` and
`seal_observer_history_generation_guarded` methods. Receiving peer events can fill
an observer's generation; sealing them does not unlock authoring. A current
policy change remains a separate host-authorized operation, not a grant read
from stored files. Immutable observer transport restrictions remain obligations
of the corresponding adapter.

Former authors whose current policy is read-only use separately named
`enable_read_only_segmented_history_guarded` and
`seal_read_only_history_generation_guarded` operations. They preserve a nonzero
authored prefix and future native history without borrowing an author grant or
pretending to satisfy the strict zero-authored observer contract. This
[read-only lifecycle](READ_ONLY_HISTORY_ARCHIVAL.md) is qualified in native and
normal Wasm consumers and the explicit SDK/store family described below.

## Retain native files and replay every cut

`segmented_checkpoint_json` returns
`breditor/review-segmented-history-session` version 1. Its outer record retains
the root generation ID, exact original root string, immutable sealed strings
and one active string. Each `breditor/review-history-segment` version 1 binds
its generation, predecessor generation and domain-separated file SHA-256,
global event offset, complete newly appended events and that cut's exact local
history/cursor.

Append order remains causal and actor-contiguous. Late concurrent peer inputs
are appended to the current generation; they never reorder a sealed file.
Materialization still uses deterministic native causal ordering. Actor event
hashes, counters, dependency closure and original principal bindings are
validated across generation boundaries, not restarted at each file.

`restore_segmented_json` takes an independently chosen document/schema binding
and fresh current actor policy. It strictly admits the original root, verifies
every file link and offset, and natively validates each retained event and
author-history cut. A hash-valid file with an invalid action, fork, broken causal
frontier or forged Undo/Redo partition still refuses. Saved access permissions
are absent. Matching file hashes alone are neither native replay nor authority.

The old `checkpoint_json` getter refuses segmented owners. The old restore
function refuses the new outer format, and the new restore refuses the original
format. A prepared native batch likewise has a separately named
`segmented_checkpoint_json` getter. Event frames and batch receipt digests retain
their original native meaning; selecting generations does not itself make an
older client or server capable of retaining a longer stream.

## Preserve actual source continuity

`verify_recovery_origin_guarded` still requires two genuine native owners with
current observations and matching binding/actor/principal. A segmented current
owner retains an original-family origin inside its exact original root. A
segmented origin additionally requires the same root ID/string, unchanged
sealed-prefix files and its active event prefix in the same retained generation.
Equal visible discussions or a re-sliced event set cannot replace those files.
Verification imports no event and grants no current permission.

Mutable staging copies own their event/history buffers. Only immutable root and
sealed strings are shared between staged owners. Failed native admission cannot
publish a partly appended batch, replace the live history cursor or acknowledge
new input. The caller still retains/retries missing-dependency frames under the
existing transport contract.

## Keep explicit limits and remaining integration

Original review owners keep their 8,192-event and 16 MiB checkpoint bounds.
Each new generation also retains at most 8,192 events and 16 MiB; the new archive
has a separate 65,536-event, 64-generation and 64 MiB combined ceiling. The
generation count includes root and active, and archive bytes include nested JSON
escaping. IDs are at most 128 ASCII bytes, start with an alphanumeric character
and otherwise admit alphanumerics plus `.`, `_`, `:`, `-`. Frame budgets remain
128 events and 1 MiB. Reaching capacity refuses atomically; rollover is explicit.
No file, event or history item is silently evicted.

These are bounded retention contracts, not unlimited lifetime, compaction or a
replay-speed guarantee. Document and review families are independent choices.
Replay admission uses an immutable birth index, checked against the preserved
full-prefix validator on valid and corrupted histories. Actual live authority
and visible register materialization retain their original implementation.
Atomic SDK heads select both native owners explicitly; neither local/relay
transport nor a document segment implies segmented comments. The native reference
host now selects document/comment retention explicitly; this does not negotiate
a policy for an older client or rotate its log. Matching relay/client
capabilities and physical log generations remain required. Reconnecting offline
peers must preserve their original actors and counters.

The opt-in Wasm owner exposes the explicit version-one family through
`review_history_generation_version`, `review_history_family`, the author and
observer enable/seal methods, `enable_segmented_review` and
`review_segmented_checkpoint`. These are native-owner APIs, not automatic SDK
facade selection. Original event frames remain independently readable by an
original peer within that peer's original capacity.

The SDK facade separately offers `enableReviewHistoryGenerations`,
`enableObserverReviewHistoryGenerations`, the read-only former-author lifecycle,
the corresponding seals, `enableSegmentedReview` for exact cold recovery and
`reviewSegmentedCheckpoint` for the selected family. Complete matching native
capabilities are required. Boundaries refresh composite guards without creating
an event. Pinned original paired and document-generation stores refuse switching
comment family. `SharedIndependentHistoryPersistentSession` is the separate
[atomic client store](INDEPENDENT_HISTORY_STORAGE.md), not an upgrade of those
old stores. Its two native history families are independently selected.

Source and fresh installed consumers each cover 72 author configurations and
six observers, exact root/sealed files, cold recovery under current policy,
original offline peer frames, native receipts, image anchors and future review
Undo/Redo. The qualification also compares exact original-family data in both
runtime directions. Retention bounds are not a measured latency envelope.

Authenticated relay delivery for this new family, complete provider/client
reconciliation, historic-copy decisions and authenticated
whole-room activation remain required. This native contract does not complete
feature parity or close a V1 release gate.

## Continue a V1 comment archive

The native continued family is selected explicitly as `continued-v2`. Its
`breditor/review-segmented-history-session` version 2 archive retains the exact
V1 root and sealed file strings, followed by the exact V1 active file as a
seal. `continuedAfter` counts sealed files through that boundary. The new active
file links to that last V1 file by generation ID and digest. Every file before
the boundary is admitted under the V1 budgets. Cold replay uses the continued
budgets from the first file after the boundary.

The continued archive admits up to 262,144 retained events, 256 generations
including root and active, and 256 MiB of encoded archive bytes. File and frame
limits still apply independently, so bytes can reach their ceiling before the
event count. An empty active V1 file may be sealed only at the continuation
boundary. Later seals require a nonempty active suffix. Generation IDs remain
unique across the full retained archive.

Use `continueReviewHistory` or `continueReadOnlyReviewHistory` on an unpinned
`SharedRichEditor` with V1 comment history. Both require the current native
document and comment observations. Continuation refreshes the comment guard,
preserves the event clock and both Undo/Redo branches, and keeps the current
host access. Retained anchors are checked against the actual document owner.
Old peers continue to supply events under the existing frame and receipt
contract. A failed transition keeps the V1 archive and observation valid.

Use `reviewContinuedCheckpoint` to export the exact V2 string and
`enableContinuedReview` to attach it to the matching cold document owner with
fresh host policy. Each archive reader admits its explicitly selected version.
The SDK supports these operations with original, segmented, and continued
document owners. Existing persistent storage pins refuse a continued comment
archive. Atomic durable adoption needs a paired storage contract that can
retain and compare both continued lanes. Relay snapshot and restart adoption
also require an explicit server storage profile.
