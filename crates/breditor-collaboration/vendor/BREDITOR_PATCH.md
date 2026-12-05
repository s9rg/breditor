# Pinned Loro history-order patch

This directory retains the complete crates.io `loro-internal` 1.16.2 source,
including its manifest, tests, source instructions and upstream MIT license.
The archive's VCS metadata identifies upstream commit
`af130d97d8b110add13283fc5bfc81d97a9a609f`, path `crates/loro-internal`.
The original crate archive has SHA-256
`8d5806b65ee68c3ae7891959dd968898860dab74fbf6498b312de9b548dce5ec`,
matching the former registry lock entry. At source promotion, a byte comparison
of all 197 archive files found modifications only in `src/handler.rs` and
`src/state.rs`.
No registry-cache or default editor/Wasm source is modified. The optional
canonical collaboration workspace, its legacy qualification manifest and the
reference relay use this same retained path override. Source promotion moved
the tracked internal-engine tree byte-for-byte; it did not rebase or modify the patch.

The optional canonical crate also retains the public `loro` 1.16.2 facade from
the same upstream commit, path `crates/loro`. Its original archive SHA-256 is
`8e86dea63b66576db244cbc3a40bdb17517263c93f318e2fbe08aca3be1192cb`.
The facade manifest uses relative paths for the retained `loro-common`,
`loro-delta`, `loro-internal` and `loro-kv-store` dependencies. The facade also exposes the existing Breditor-private
native-history staging function in `src/lib.rs` (introduced in `3585d02b`).
The canonical crate and legacy research/relay graphs explicitly depend on the
retained facade and engine paths because downstream applications ignore a
dependency's `[patch]` section.

The upstream source does not promise byte-identical future native/Wasm history.
Breditor's same-writer journal requires exact causal operations after restart,
not just equivalent visible content. A paragraph join/remote insertion/Undo/Redo
vector reproduced different operation identities in all three browser engines:
equal-depth root/mergeable containers exchanged positions in the authored Redo.

The bounded patch establishes authoring order at three existing engine seams:

- `src/state.rs`: preserve path length and creation-counter ordering, then break
  ties by the canonical container identity string rather than hash-map order.
- `src/handler.rs`: apply a map diff's keys in lexical order.
- `src/handler.rs`: apply each pending text-mark set in lexical key order.

It changes authoring order, not operation schemas, state conflict resolution,
wire encoding or cursor transformation. Parent-before-child order remains the
primary key. Opaque binary dictionary packing is still noncanonical.
The private shared model, engine tag and journal family change explicitly so
old experimental journals/frames cannot silently mix authoring contracts.

The version-vector map uses `imbl` 7.0.2, as in newer versions of Loro. This
update changes `Cargo.toml` and `src/version.rs` and keeps the existing hash
builder and Postcard serialization. It removes `im` and its `sized-chunks`
dependency from the locked collaboration and relay graphs.

The facade and internal engine also use the retained `loro-delta` 1.13.0
archive from upstream commit `31747b9e7a27c6c6b6b4710ca14addf9bb3e36b3`,
path `crates/delta`. The original archive SHA-256 is
`96f381e7fb5d4bf5605b4f4a9241f3adf61403ded978d757552004c8302cccbb`.
The manifest pins `heapless` to 0.9.4. The Rust sources, MIT license and
remaining archive files match the registry archive. Both retained Loro
manifests use a relative path so downstream Cargo graphs select the same
patched dependency. The Wasm and relay notice builders include its license.

The retained `serde_columnar` 0.3.14 manifest selects Postcard's `alloc`
feature with default features disabled. The crate uses the allocating encoder
and decoder, so this removes its unused `heapless-cas` dependency. Both the
internal engine and `loro-common` select the retained encoder. The facade and
internal engine use the retained `loro-common` and `loro-kv-store`, and the
latter uses the same `loro-common`. These local dependencies keep the optional
Postcard feature disabled for downstream builds as well.

- `loro-common` 1.16.0, `crates/loro-common` at `30e786e8da6d37934804e55d471bd87b30b9244e`.
  Archive SHA-256 `2146b353a56b0a743f8643725cb9f42dfe209665939b59db901ecea732a3ab29`.
- `loro-kv-store` 1.16.0, `crates/kv-store` at `30e786e8da6d37934804e55d471bd87b30b9244e`.
  Archive SHA-256 `841e206d3749fd14f23e64985be230dad2b2199da1d381c44c3dd0d2b9583fcc`.
- `serde_columnar` 0.3.14, `columnar` at `06663cfc569c6c770b28688f015f8a87fc04e156`.
  Archive SHA-256 `2a16e404f17b16d0273460350e29b02d76ba0d70f34afdc9a4fa034c97d6c6eb`.
  `LICENSE` comes from the [upstream revision](https://github.com/loro-dev/columnar/blob/06663cfc569c6c770b28688f015f8a87fc04e156/LICENSE).
  License SHA-256 `a9af0e3a3ded007f9914a1125b736ec526d469105c6577e367e2a9ca4de39d6b`.

The original archive files in these three crates match the registry bytes
except for their dependency manifests. The Wasm and relay notice builders
inventory all six retained crates.

Regression coverage belongs to the first-party experiment tests and the native
golden-vector/browser suite. The identical three direct ordering tests fail on
the unpatched registry dependency and pass with this patch: container identity,
map key and text-mark key ordering each have an independent regression.
The historical WebKit runtime fault is unrelated;
this patch does not claim to repair it. Upstream publication or a pull request is
not part of this local checkpoint. Rebase/removal requires retaining the same
tests and auditing the upstream diff; do not silently replace this source.
