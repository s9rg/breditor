/** Open the pinned f715175 shared input-rule journals using only installed package routes. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {SharedRichEditor,compileStandardLayoutSharedProfileV3,compileStandardRichSharedProfileV4,restoreSharedTypingEditor} from "@breditor/collaboration";
import * as wasm from "@breditor/collaboration/wasm";

const sha = value => createHash("sha256").update(value).digest("hex");
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const binary = readFileSync(new URL(import.meta.resolve("@breditor/collaboration/wasm-binary")));
wasm.initSync({module: binary});
const artifact = read("shared-input-rules-f715175/journal.json");
const fixtureSha256 = sha(artifact);
assert.equal(fixtureSha256, "a2abc0824f5fc931f569367a01e3df36e40138f85398ac5e914dcf84089a0ca8");
const layout = read("shared-v3-first-sdk/journal.json");
assert.equal(sha(layout), "523503c789139c403b819ba58ff7311cc7e39ed1dc92530468b7988a0aba167b");
const config = JSON.parse(read("shared-v3-first-sdk/profile.json"));
const {room, clock} = JSON.parse(layout);
const fixture = JSON.parse(artifact);
assert.equal(fixture.producer.commit, "f715175d97f20d5fa1048f8303c7199215038d81");
assert.deepEqual(fixture.rules, ["markdown-v1", "autolink-v1"]);

const href = run => run.formats.find(format => format.type === "breditor-inline/link")?.properties["breditor-inline/href"] ?? null;
const runs = node => node.kind === "text" ? [[node.text, href(node)]] : (node.children ?? []).flatMap(runs);
const shape = owner => JSON.parse(owner.documentJson()).root.children.map(block => [block.type, runs(block)]);
// Visible blocks at the checkpoint and after each producer history step: an undone conversion keeps its literal text.
const peer = ["breditor/paragraph", [["# visible", null]]];
const link = "https://example.com/";
const explicitPlain = [["breditor/bullet-list", [["north! https://example.com ", null]]], peer];
const explicitLinked = [["breditor/bullet-list", [["north! ", null], ["https://example.com", link], [" ", null]]], peer];
const typingLinked = [["breditor/heading", [["Plan", null]]], ["breditor/paragraph", [["see ", null], ["https://example.com", link], [" ", null]]]];
const typingDone = [["breditor/heading", [["Plan", null]]], ["breditor/paragraph", [["see ", null], ["https://example.com", link], [" ok", null]]]];
const expected = {
  explicit: [explicitPlain, explicitLinked, explicitPlain,
    [["breditor/bullet-list", [["north! https://example.com", null]]], peer], explicitPlain, explicitLinked],
  typing: [typingLinked, typingDone, typingLinked,
    [["breditor/heading", [["Plan", null]]], ["breditor/paragraph", [["see https://example.com ", null]]]], typingLinked, typingDone],
};

const owners = [], profiles = [];
const realNow = Date.now;
let time = clock + 2_000_000;
function own(owner) { owners.push(owner); return owner; }
function compile(factory, configuration) { const profile = factory(wasm, configuration); profiles.push(profile); return profile; }
function refuses(open, reason) {
  let opened;
  try { assert.throws(() => { opened = open(); }, reason); }
  finally { opened?.free?.(); }
}

const summary = {};
try {
  Date.now = () => time;
  const profile = compile(compileStandardLayoutSharedProfileV3, config);
  const routes = {
    explicit: journal => own(new SharedRichEditor(profile.restore(room, journal))),
    typing: journal => own(new SharedRichEditor(restoreSharedTypingEditor(profile, fixture.typing.room, journal))),
  };
  for (const kind of ["explicit", "typing"]) {
    const {checkpoint, history, undoDepth, redoDepth, documentSha256} = fixture[kind];
    let owner = routes[kind](checkpoint);
    assert.equal(owner.checkpointJson(), checkpoint);
    assert.deepEqual([owner.view().undoDepth, owner.view().redoDepth, sha(owner.documentJson())], [undoDepth, redoDepth, documentSha256]);
    assert.deepEqual(shape(owner), expected[kind][0]);
    let journal = checkpoint;
    for (const [index, {command, sha256}] of history.entries()) {
      time += 2_000;
      assert.equal(owner[command](), true);
      journal = owner.checkpointJson();
      assert.equal(sha(journal), sha256, `${kind} step ${index} differs from the pinned producer`);
      owner = routes[kind](journal);
      assert.equal(owner.checkpointJson(), journal);
      assert.deepEqual(shape(owner), expected[kind][index + 1], `${kind} step ${index} visible content`);
    }
    summary[kind] = {exactColdReopens: history.length + 1, exactProducerHistorySteps: history.length};
  }
  // Wrong history policy, room and adjacent language readers refuse on purpose.
  const newer = compile(compileStandardRichSharedProfileV4, {...config, formatVersion: 4});
  refuses(() => profile.restore_typing(room, fixture.explicit.checkpoint), /invalid JSON envelope/);
  refuses(() => profile.restore(fixture.typing.room, fixture.typing.checkpoint), /invalid JSON envelope/);
  refuses(() => profile.restore("foreign-room", fixture.explicit.checkpoint), /rich journal room binding/);
  refuses(() => newer.restore(room, fixture.explicit.checkpoint), /rich replica journal version/);
  refuses(() => restoreSharedTypingEditor(newer, fixture.typing.room, fixture.typing.checkpoint), /shared typing checkpoint binding/);
} finally {
  Date.now = realNow;
  for (const owner of owners.reverse()) owner.dispose();
  for (const profile of profiles.reverse()) profile.free();
}

console.log(JSON.stringify({passed: true, modelVersion: 13, journalVersion: 14, fixtureSha256, producerCommit: fixture.producer.commit,
  wasmSha256: sha(binary), ...summary, wrongReaderRefusals: 5}));
