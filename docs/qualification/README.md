# Frozen qualification inputs

Do not add new result files here. During the alpha, a hosted or local
qualification result is recorded in [the readiness ledger](../v1-readiness.json)
as a GitHub Actions run reference:

```json
{"run": 46741762618, "workflow": "Candidate qualification / default-matrix",
 "commit": "<full 40-character SHA>", "summary": "What passed, in one or two sentences."}
```

The six JSON files in this directory stay at their paths because scripts and
tests read them as pinned historical inputs (`scripts/qualify-native-safari.mjs`,
`scripts/input-rule-historical-pins.json`, the physical-room carry checks).
`scripts/check-v1-readiness.test.mjs` fails if the directory gains a file.

Earlier dated records are archived unchanged in
[docs/archive/qualification/](../archive/qualification/). See
[the release plan](../V1_RELEASE_PLAN.md#how-evidence-is-recorded).
