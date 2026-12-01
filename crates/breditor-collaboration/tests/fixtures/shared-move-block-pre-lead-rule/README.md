# Shared `move_block` from before the item lead-line rule

Emitted by `a5adba226b1757550a49eb77d68ba13946283e61`, the last source before shared
`move_block` enforced the list/task-item lead-line rule (#425, see
[SHARED_BLOCK_DRAG.md](../../../../../docs/SHARED_BLOCK_DRAG.md#native-admission)).
Current code refuses both moves below when a writer authors them, so these files cannot
be regenerated; `capture.rs` is the generator that ran on that source
(`BREDITOR_PRERULE_FIXTURE=<out> cargo test --test gen_prerule_move_fixture`), kept for
reference only and not compiled here.

The room is `a, L [I [lead, N [n [np]], tail]], T [K [kp]], z`.

- `journal.json` (SHA-256 `470c0a8e087a75af9c6ae5dedd6e4d26af627aae33f66160e5ad3e99e3cb2aec`):
  writer 101's checkpoint after it moved `lead` to the root before `a`, leaving `I`
  starting with its nested list `N`.
- `peer-frame.json` (SHA-256 `ed8d5015d529463f6b6a8b2bc4c91944b12ce3529c2ac8714be4b056570a629b`):
  the update frame of writer 102 (an old peer), which concurrently moved `kp`, the only
  block of task item `K`, to the root end.
- `documents.json`: the documents the old code projected for the saved journal
  (`journal`) and after writer 101 received the peer frame (`merged`). Both items lead
  with their projected fallback paragraph.

`journals_and_peers_from_before_the_rule_still_restore_and_merge` in
`rich_replica_move_lead_contracts.rs` checks that the current reader restores the
journal unchanged to the same document, merges the old peer's frame to the same
document, keeps the old move as writer 101's own Undo step, and admits later moves
against the merged projection with the current rule.
