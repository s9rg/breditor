# Supported history and document lifetime limits (V1)

Status: **approved by the owner on 2026-12-08.** These are the V1 supported
limits for shared editing history, offline recovery and relay storage. Below
the supported limits, Breditor guarantees exact recovery, convergence and the
stated Undo/Redo window. At a hard bound, input is refused visibly and the last
durable cut is kept: nothing is truncated or evicted silently.

## Client (shared sessions)

| Limit | Supported | Hard bound | Beyond the hard bound |
| --- | --- | --- | --- |
| Journal family | generation family (`SharedSegmentedPersistentSession`, or continued history) | original single journal: 16 MiB | the original family stays readable but is not a supported long-lived configuration |
| Active generation | automatic rollover at **12 MiB** or 750 replay entries (`automaticRollover: true`) | 16 MiB / 1,000 entries per generation file | the seal is refused and reported through `onError`; admitted edits stay eligible for persistence |
| Undo/Redo window | the current generation and **one predecessor** seal | the native Undo item limit | deeper history is best effort |
| Retained archive (segmented) | until the native archive bound | 64 generations and a 64 MiB complete checkpoint | edits and saves are refused (`local-save-failed` / `failed`); the last durable cut reopens exactly. Use continued history and portable predecessor compaction for longer lifetimes |
| Comments | 8,192 review events | 16 MiB review checkpoint | refused, as above |
| Local version catalog | 32 named versions | 4 MiB per packet, 32 MiB record | refused |

Automatic rollover: open writable segmented or continued sessions with
`automaticRollover: true` (see [Segmented session recovery](SEGMENTED_SESSION_RECOVERY.md#automatic-rollover)).
The 12 MiB threshold leaves 4 MiB of the 16 MiB hard file budget as
headroom; the original single-journal family reached that budget in round 109
of the two-peer edit/Undo boundary workload in installed Chrome.

### Latency within the supported policy

Local typing and Undo replay the active generation's retained history, so their
cost follows the active generation's entry count, which automatic rollover
bounds at 750 entries. In the installed Chrome drill (Apple M1 Pro,
[2026-12-08-installed-history-latency.json](archive/qualification/2026-12-08-installed-history-latency.json)),
the author's typing p95 rose from 15 ms at 50 entries to 94 ms at 661 entries,
and Undo p95 from 14 ms to 101 ms, linear in the entry count. The original
single-journal record reached 219 ms typing p95 by round 100. Admitting a full
update frame grows with total history (to about 0.7–0.9 s per frame near the
archive bound) because this workload exchanges full frames; relays deliver
incremental frames.

## Relay

| Limit | Supported | Hard bound | Beyond the hard bound |
| --- | --- | --- | --- |
| One physical log generation | rotates automatically | 4,096 records or 256 MiB | rotation into the next physical generation |
| Retained log per segment | **200,000 accepted groups or 400 MiB** | 64 physical generation files including the room's seed file (258,049 records with small records) or 512 MiB WAL | appends and group admissions are refused (`physical rotation generation or capacity` at the record bound) and the last durable cut is kept; run the documented segment handover before the supported limit |
| Version catalog | 1,024 versions | 64 MiB | publication refused |
| Cold start | measured 345 ms and 31 MB RSS for 129 WAL files (1.5 MB) | — | — |

The retained record bound is 258,049 records, not 64 × 4,096 = 262,144,
because a generation-log room keeps its seed in its own first generation
file, which uses one of the 64 file slots and leaves 63 full files of 4,096
records (1 + 63 × 4,096). The record bound and its refusal code are stated
as measured in PR #868 (owner approved 2026-12-23); the byte bounds were not
reached in that workload.

Operators read `Room::storage_capacity` (`ServerRoomStorageCapacity`: the
active and retained record and byte allowances and the remaining rotation
slots) and run the
[segment handover](SERVER_NATIVE_HISTORY_GENERATIONS.md) before the supported
limit, so the hard bound is never part of normal operation.

## Evidence

- `docs/archive/qualification/2026-11-23-installed-chrome-shared-journal-boundary.json`:
  original journal refusal at round 109 (16 MiB).
- [`2026-12-24-installed-shared-journal-limits-engines.json`](archive/qualification/2026-12-24-installed-shared-journal-limits-engines.json):
  the same original-journal workload in Chromium, Firefox and WebKit, three
  runs each: refused at round 109 with `rich journal bytes`, both owners
  unchanged and reopened exactly at their saved cuts; and the 1,000-entry
  bound reached by one owner's Undo/Redo, the next Redo refused with
  `rich journal entries`
  ([spec](../experiments/editor-browser-memory/shared-journal-boundary.spec.mjs)).
- [`2026-12-24-installed-review-catalog-limits.json`](archive/qualification/2026-12-24-installed-review-catalog-limits.json):
  comments and the local version catalog at their limits in Chromium,
  Firefox and WebKit: a review checkpoint of exactly 16 MiB, 32 named
  versions and a 32,927,645-byte paired record, each refused one past with
  its named error, unchanged and reopened exactly. 8,192 comment events were
  reached and the next refused in Chromium and WebKit (about 50 minutes
  each, because each comment's cost grows with the retained events); the
  first Firefox run was stopped at 5,632 events. The largest
  packet a shared owner can capture is 4,112,032 bytes because its causal
  view is bounded at 4 MiB; a padded packet past 4 MiB is refused
  ([spec](../experiments/editor-browser-rollover/review-catalog-limits.spec.mjs),
  [summary](SIZE_BUDGETS.md#comment-version-catalog-and-original-journal-limits)).
- [`2026-12-25-installed-review-events-firefox.json`](archive/qualification/2026-12-25-installed-review-events-firefox.json):
  8,192 comment events in Firefox, one run of 13 h 47 min without the
  measurement lock: the next comment and an Undo of a comment were refused
  with `review resource limit: events`, unchanged, and the session reopened
  exactly in 1.93 s. Run it with `BREDITOR_EDITOR_ROLLOVER_REVIEW_LIMITS=1
  BREDITOR_EDITOR_ROLLOVER_LIMITS_ENGINE=firefox
  BREDITOR_EDITOR_ROLLOVER_REVIEW_LIMITS_ONLY=events` and a
  `BREDITOR_EDITOR_ROLLOVER_LIMITS_TIMEOUT_MS` above the expected run time.
- [`2026-12-24-native-relay-version-catalog-limits.json`](archive/qualification/2026-12-24-native-relay-version-catalog-limits.json):
  1,024 relay versions and 69 packets of 962,544 bytes (66,415,536 bytes),
  the next refused with `version catalog budget` and a padded packet past
  4 MiB with `version packet byte budget`, nothing appended and an exact
  reopen (`experiments/relay/src/room/limit_costs_tests/versions.rs`). A relay
  room cannot produce a real packet near 4 MiB, because each reader joins
  through one catch-up frame with at most 1 MiB of engine payload.
- [`2026-12-23-installed-shared-undo-window.json`](archive/qualification/2026-12-23-installed-shared-undo-window.json):
  Undo and Redo of a peer's edit timed in the current generation, one seal
  back and after a cold reopen, and one more seal back (outside the supported
  window), in Chromium, Firefox and WebKit
  ([spec](../experiments/editor-browser-rollover/undo-window-limits.spec.mjs),
  [summary](SIZE_BUDGETS.md#local-undo-capacity-and-shared-undo-window)).
- `docs/archive/qualification/2026-11-23-installed-chrome-shared-journal-rollover.json`
  and `-journal-two-seals.json`: Undo/Redo and an offline edit across two
  seals.
- `docs/archive/qualification/2026-11-30-installed-shared-generation-memory.json`:
  160 rounds, five seals per writer, ten exact reopens.
- [`2026-12-08-installed-chrome-supported-history-limits.json`](archive/qualification/2026-12-08-installed-chrome-supported-history-limits.json):
  the approved policy in headed native Chrome. The receiving writer rolled over
  automatically five times at about 12.7 MB increments; an edit kept across an
  automatic seal was undone and redone from the predecessor generation and
  survived an exact cold reopen; at round 328 the 64 MiB archive refused the
  next frame visibly and both writers reopened exactly at their durable cuts.
- [`2026-12-21-installed-supported-history-limits-engines.json`](archive/qualification/2026-12-21-installed-supported-history-limits-engines.json):
  the same drill in pinned Playwright Chromium 151, Firefox 153 and WebKit
  26.5 on an Apple M1 Pro. All three passed with the same five automatic
  seals (rounds 85, 154, 213, 266 and 314), predecessor Undo/Redo, exact cold
  reopen, and the refusal at round 328. The runs took 6.0, 26.6 and
  6.8 minutes. The author's typing p95 peaked at 87.2 ms in Chromium,
  399 ms in Firefox and 109 ms in WebKit, and Undo p95 peaked at 92.4, 455
  and 131 ms. The receiver's full-frame admission p95 peaked at 0.80, 3.66
  and 1.18 s. No V1 budget covers shared typing at these entry counts.
  Select the engine with `BREDITOR_EDITOR_ROLLOVER_LIMITS_ENGINE=chromium`
  (or `firefox` or `webkit`). Firefox needs a longer timeout:
  `BREDITOR_EDITOR_ROLLOVER_LIMITS_TIMEOUT_MS=7200000`.
- `experiments/editor-browser-rollover/supported-history-limits.spec.mjs`
  (`scripts/fixtures/editor-consumer/supported-history-limits.mjs`): the
  approved policy in installed Chrome. Automatic rollover at the default
  policy runs until the archive bound; it checks Undo/Redo across the
  predecessor generation, cold reopens after automatic seals, and that the
  refusal keeps the last durable cut. Run it with:

  ```sh
  BREDITOR_EDITOR_ROLLOVER=1 node scripts/check-editor-package.mjs
  BREDITOR_EDITOR_ROLLOVER_LIMITS=1 BREDITOR_EDITOR_CONSUMER="$(node -p 'require("./target/editor-installed-consumer.json").consumer')" \
    npx playwright test --config experiments/editor-browser-rollover/playwright.config.mjs
  ```

- `experiments/relay/src/room/log_generations/tests/staging_capacity.rs`:
  exhausted rotation slots and staging budgets refuse with the active WAL
  budget intact and offline history and future Undo preserved.
- `docs/archive/qualification/2026-11-24-native-relay-cold-start-memory.json`
  and `experiments/relay/src/log.rs` / `log/generations/format.rs` for the
  relay bounds.
- [`2026-12-23-native-relay-limit-costs.json`](archive/qualification/2026-12-23-native-relay-limit-costs.json):
  an opt-in native workload (`experiments/relay/src/room/limit_costs_tests.rs`)
  filled one generation-log room with durable records on an Apple M1 Pro.
  Each append took p50 3.8–7.3 ms and p95 4.9–12.7 ms per 4,096-record file,
  and a group admission took p95 15.8 ms at the start and 15.3 ms at the
  200,000-group threshold, where the room reported 58,100 records remaining.
  The room's first generation file holds only its seed and uses one of the 64
  file slots, so the segment's capacity report and its refusal both came at
  258,049 records (1 + 63 × 4,096), the bound stated in the table above.
  That append, and a group admission, were refused with
  `physical rotation generation or capacity`.
  Nothing was appended, and the segment reopened at its last durable cut in
  294 s (measured before the relay group-staging change in PR #867). The byte thresholds were not reached: with small records the 64
  files held about 90 MB.
- [`2026-12-24-native-relay-restart-scaling.json`](archive/qualification/2026-12-24-native-relay-restart-scaling.json):
  an opt-in cold-restart scaling series (`experiments/relay/src/room/restart_scaling_tests.rs`).
  Replay used to run the log's full custody guard over every generation file
  for each replayed record. It now runs that guard when replay opens and again
  before the room is used, so role-change rooms reopen in linear time: 0.27 s
  at 80,000 records instead of 28 s. Writer groups now replay without a
  staging fork and reopen 1.6 to 3 times faster: 4.4 s instead of 9.4 s for
  900 original-transport groups. Writer-group replay still grows faster than
  linearly, because each group re-validates the whole document and each
  receipt hashes the author's whole history. The 294 s figure above predates
  both changes.
- [`2026-12-24-native-relay-full-segment-cold-reopen.json`](archive/qualification/2026-12-24-native-relay-full-segment-cold-reopen.json):
  the full segment re-measured after both changes. The identical retained-log
  workload again reached and refused at 258,049 records and reopened exactly
  in 1.90 s instead of 294 s. Three cold reopens of one 258,049-record
  role-change room took 1.06, 1.06 and 1.40 s, each matching the live room,
  with a peak RSS of about 15 MB. The host was shared and heavily loaded, so
  the fill itself took 59.9 min.
  Owner decision 2026-12-24: writer receipts keep the current V1/V2 lineage
  digests for V1; no chained prefix-digest transport version. Cold restart of
  rooms with very long writer-group histories stays super-linear and is
  accepted.
