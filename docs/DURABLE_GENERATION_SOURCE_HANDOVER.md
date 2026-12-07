# Durable generation source handover

The native relay has a separate opt-in prepared source intent. It durably retains
the complete generation native/raster archive before committing a source-bound
deployment epoch. A cold restart can distinguish preparation, that exact seal,
and an unrelated superseding claim. None is a replacement serving grant.

Existing archives, default routers, ordinary claim semantics and revision-one
104-byte deployment frames keep their meanings. This supplies a durable source
decision prerequisite, not authenticated whole-room activation or V1 approval.

## Prepare complete DATA first

Call `LogGenerationServerBackupHandle::prepare_handover` with current account
authentication, an absent trusted private directory and the selected whole source
identity. It verifies actual owner access, captures the complete native/raster
source under the serving epoch, and checks the selected identity before creating
any intent directory. Source edits can continue after capture while immutable
DATA is written; preparation neither freezes future edits nor claims an epoch.

The existing joined archive is streamed into `source.backup`, synced and read
back under a byte budget. The closed canonical `intent.json` is then synced,
with the actual private directory and immutable file witnesses, complete source
identity, prior epoch, fresh random salt, encoded length and planned epoch.
Retain the returned `PreparedLogGenerationHandoverIdentity` independently
before sealing. A partial preparation is preserved, not silently completed,
overwritten, repaired or interpreted as a committed fence.

Preparing avoids another complete encoded archive copy when writing. Existing
capture/admission payload limits still apply. Cold admission owns native archive
bytes; this is not a streaming-memory or performance qualification.

## Commit the exact selected source

Call `seal_prepared_handover` with the actual prepared owner and its separately
selected identity. It authenticates again and acquires the real exclusive epoch
permit before room and raster locks. It rechecks every immutable intent file,
the exact prior epoch and complete actual source. Physical rotations and
unreferenced rasters count even when document clocks do not change.

Only equality permits an append. The 32-byte nonce commits to a separately
domained canonical tuple of the complete source, prior selection, random salt,
actual intent directory/file witnesses and archive length. The existing frame
encoding is unchanged. An unrelated claim at the same ordinal has a different
nonce and cannot count as this source decision. No caller callback splits the
final source/file checks from the synced fence.

The temporary new lease is closed before exclusion is released and is never
returned. The returned object owns retained DATA, not a replacement router,
permission, provider closure, client ACK or delivery decision. Old participating
native writers and final upload publication remain fenced by their old epoch.
Stale source choices append nothing and preserve newer accepted work.

## Hand over from an activated recovery host

An `ActivatedNativeLogGenerationHost` can prepare its next handover with
`prepare_next_handover`. Obtain the expected current native and raster
identity from its recovery handle. Preparation requires the actual current
serving epoch, the retained original recovery directory, the preceding source
intent and any durable activation checkpoint. It writes the next intent to an
absent private directory while the current host can continue serving.

Retain the new intent identity independently and call `seal_next_handover`
with the same activated host and prepared intent. The seal compares the complete
current cut again under the exclusive epoch permit. A changed cut leaves the
current host serving. A successful seal fences earlier handles and leaves the
prepared archive available to restore and verify a fresh successor. The same
native activation steps apply to that successor. Its client and provider
reconciliation remains a separate step.

## Verify client cuts from before the handover

The successor's ordinary `verify_delivery_path` still starts at its actual
restore origin. For client journals that selected earlier cuts, first verify
that ordinary successor-local path, then call
`verify_handover_delivery_path` with the earlier complete archives and their
independent ordered pins. Supply the actual retained source intent, its
independently saved choice and the deployment authority that recorded the seal.

The verifier checks each earlier native and raster archive against its next
cut, then checks that the final earlier cut is fully present in the sealed
origin. The successor-local proof continues from that origin through the
current protected registrations and complete native and raster cut. Both path
segments share the 4,096-cut and 2 GiB input budget. An unsealed copy with the
same bytes or a reversed raster-only cut cannot establish continuity.

The result rechecks the actual seal and live successor on use. Its detached
identity includes the sealed epoch and both sets of path pins. It carries no
private file witnesses, acknowledgements or serving grant. This native proof
provides the ancestry prerequisite for SDK reconciliation. The existing
delivery-path format still covers only the successor-local segment.

An operator can provision the optional
`/recovery/generation-handover-delivery-path/v1/check` read with
`prepare_log_generation_handover_delivery_path_recovery_control`. Retain
`handover_identity()` independently and open the SDK checker with
`SharedServerLogGenerationDeliveryPathRecoveryHost.openHandover`. The distinct
canonical JSON envelope binds the seal and earlier cuts to the existing
successor path and provider selector. It shares the same operator credentials,
origin rules and request quota as the successor-local routes. The SDK rechecks
the handover on both sides of current provider reads. It exposes the earlier
pins via `handoverSelection()` for reconciliation.

`node scripts/check-handover-path-sdk.mjs` runs the same actual two-relay
workflow with the built SDK and with an independent offline package install.
The fixture checks provider reads and rejection after the successor accepts
new work. The [selected delivery journal](SELECTED_DELIVERY_JOURNAL_RESUME.md)
uses this read to resume across a changed origin. Whole-room activation
and metadata settlement still have separate admission requirements.

## Cold reopen and status

`PreparedLogGenerationHandover::open` requires the independently retained intent
identity and exact private root. It re-admits canonical metadata, native/raster
archive bytes, all bounds and actual inodes under exclusive file custody. A
copied directory or identity DTO is not another owner. No file is recreated or
repaired. No account-facing read, prepare, seal or activation endpoint is added;
cold DATA access requires trusted host/filesystem configuration.

`status` rechecks immutable files and complete actual independently configured
authority lineage, including the exact previous selection. Its results are
point-in-time DATA:

- `Prepared`: the prior epoch is still current. This does not prove that the
  source has not accepted newer edits; sealing must compare its full cut again.
- `Sealed`: the exact source-bound planned nonce is retained. Later valid epochs
  can exist; this is a historical source decision, not current serving authority.
- `Superseded`: another decision replaced the prior epoch without this planned
  nonce. A higher counter alone does not establish this seal.

Malformed/incomplete authority histories or changed custody refuse instead of
selecting a convenient older state. Metadata cannot reconstruct a serving lease.
A pre-fence crash may require fresh source custody, a fresh CAS choice and an
explicit new preparation; it never revives the saved old lease or overwrites the
old intent. Post-fence ambiguity is resolved by the actual source-bound lineage,
not an in-memory success flag or a separately guessed completion receipt.

## Concurrency, cancellation and failure

Shared status reads serialize retained descriptor access: cloned file handles
share a cursor and must not race their seeks/reads. Ordinary epoch contention can
return Locked; a healthy read does not manufacture corruption. A warm intent
that observes uncertain custody permanently retires, even if old names later
reappear. Explicit cold re-admission remains a separate operation.

Dropping an awaiting future cannot cancel a started blocking worker. That worker
retains real epoch/source/store custody until it settles. It may finish the fence
after the caller stops waiting. Preserve all files and outside choices on error;
a durable epoch is not rolled back. Tests terminate a real child process before
and after epoch sync, then open original files in a new process context. They
also cancel a wait while a worker demonstrably owns real exclusion. These are
process/interruption tests, not physical power-loss or hardware qualification.

The supported backend assumes cooperating Unix file locks, private trusted
namespaces and durable fsync. Lost history cannot be detected if every independent
witness is rolled back with it. A copied ledger is not multi-machine consensus.

## Scope toward activation

Public tests exercise all ten grammar/transport choices with both server native
history lanes segmented, preserving exact offline document/comment retries,
future Undo/Redo and complete image bytes through cold intent reopen and inactive
restore. This is not a new exhaustive Cartesian claim for every history family.
Fault laws cover partial preparations, actual source changes, unrelated claims,
immutable-file replacement, abrupt process exits, cancellation and shared reads.
The [qualification](archive/qualification/2026-10-28-durable-generation-source-handover.json)
records 523 server-feature tests, 273 no-server tests, 186 plan/verifier
laws, twelve selected native laws and four public laws, all without skips.
Twenty shared-read stress repetitions complete 4,800 successful statuses. Full
logs, exact tested source, and both original failed assertion cases are retained;
this is not a whole-plan or release qualification.

Whole-room adoption still needs complete provider/client reconciliation,
historical packet/outbox settlement, explicit local-comment adoption, retention
of the actual recovered host's original archive and generation-operation custody,
and an authenticated once-only replacement transition. No bare native Room
unwrapping, saved selection or prepared source status substitutes for that closure.
All thirteen V1 gates and the full parity goal remain open.

The next native-only transition is documented in [Native generation service activation](NATIVE_GENERATION_SERVICE_ACTIVATION.md). It retains actual original/source custody and can construct a fenced native Router after fresh target authentication; it is not the missing browser/provider whole-room closure.
