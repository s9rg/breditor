import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {describe,expect,it} from "vitest";
import {exportDocx} from "../src/docx.js";
// @ts-expect-error The shared local reader fixture is a script module without declarations.
import {contentsExportDocument} from "../../../scripts/fixtures/contents-export-document.mjs";

/** The recorded Microsoft Word for Mac open check of a DOCX contents block (scripts/capture-word-contents-check.mjs). */
const record=JSON.parse(readFileSync(new URL("./fixtures/captured/word-contents-open-macos.json",import.meta.url),"utf8"));

describe("Word open check: rich V6 contents block",()=>{
 it("Word loaded one table of contents whose cached and updated entries are the headings up to its level",()=>{
  expect(record).toMatchObject({format:"breditor/word-contents-open-check",formatVersion:1,producer:{application:"microsoft-word",platform:"macos"},tablesOfContents:1,passed:true});
  expect(record.cachedEntries).toEqual(record.expected);
  expect(record.updatedEntries).toEqual(record.expected);
  expect(record.expected).toEqual(["Introduction","Method","Results"]);
  const docx=exportDocx(contentsExportDocument());
  expect(docx.ok).toBe(true);
  if (!docx.ok) throw new Error(docx.error);
  expect(record.docx.bytes).toBe(docx.value.byteLength);
  expect(record.docx.sha256).toBe(createHash("sha256").update(docx.value).digest("hex"));
 });
});
