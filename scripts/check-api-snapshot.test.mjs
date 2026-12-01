import assert from "node:assert/strict";
import {test} from "node:test";
import {frozenPackages, inventories, renderSnapshot, snapshotFile, stripComments} from "./check-api-snapshot.mjs";

test("comments are removed outside literals, and blank lines and trailing space are dropped", () => {
  assert.equal(stripComments("/** doc */\ninterface A {\n    // note\n    readonly a: string; /* inline */  \n\n}"),
    "interface A {\n    readonly a: string;\n}");
  assert.equal(stripComments(`type U = "a // b" | '/* c */' | \`x/*y*/\`;`), `type U = "a // b" | '/* c */' | \`x/*y*/\`;`);
  assert.equal(stripComments(`type Q = "say \\"// hi\\"";// tail`), `type Q = "say \\"// hi\\"";`);
});

test("a snapshot lists renamed re-exports and sorts routes' names and declarations deterministically", () => {
  const text = renderSnapshot("@breditor/example", {
    routes: [{specifier: "@breditor/example", names: [{exported: "b", declared: "b"}, {exported: "a", declared: "inner"}]}],
    declarations: [{key: "b", text: "const b: 1;"}, {key: "a", text: "function a(): void;"}],
    internal: [{key: "Hidden (packages/x/dist/y.d.ts)", text: "interface Hidden {\n}"}],
  });
  assert.match(text, /### `@breditor\/example`\n\n- a \(= inner\)\n- b\n/);
  assert.ok(text.indexOf("### a\n") < text.indexOf("### b\n"));
  assert.match(text, /## Referenced private declarations[\s\S]*### Hidden \(packages\/x\/dist\/y\.d\.ts\)\n\n```ts\ninterface Hidden \{\n\}\n```\n$/);
});

test("the frozen packages and inventories agree and map to committed snapshot paths", () => {
  assert.deepEqual(inventories.flatMap(({packages}) => packages).sort(), frozenPackages.map(({name}) => name).sort());
  assert.deepEqual(frozenPackages.map(({name}) => snapshotFile(name).split("/").slice(-2).join("/")),
    ["api/breditor-browser.api.md", "api/breditor-editor.api.md", "api/breditor-interchange.api.md"]);
});
