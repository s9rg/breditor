import {describe,it,expect} from "vitest";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import pin from "./parse5_hook_pin.json" with {type:"json"};
/**
 * Recheck guard for the parse5 tokenizer hook. `parseLinearAttributes` replaces a private parse5
 * method, so a parse5 upgrade (or any change to the installed tokenizer) must fail here until the
 * hook has been re-reviewed and the pin updated. The parity suite alone cannot see a changed caller
 * that no corpus entry exercises.
 */
const entry=fileURLToPath(import.meta.resolve("parse5"));
const root=dirname(dirname(entry));
describe("parse5 tokenizer hook pin",()=>{
  it("runs against the reviewed parse5 release and tokenizer source",()=>{
    const installed=JSON.parse(readFileSync(join(root,"package.json"),"utf8")) as {version:string};
    const tokenizer=createHash("sha256").update(readFileSync(join(root,"dist","tokenizer","index.js"))).digest("hex");
    expect({version:installed.version,tokenizerSha256:tokenizer},pin.note).toEqual({version:pin.version,tokenizerSha256:pin.tokenizerSha256});
  });
  it("is the exact dependency the package declares",()=>{
    const manifest=JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8")) as {dependencies:Record<string,string>};
    expect(manifest.dependencies["parse5"]).toBe(pin.version);
  });
});
