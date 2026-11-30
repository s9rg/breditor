import {describe, expect, it, vi} from "vitest";
import {interchangeLimits} from "../src/index.js";
import {documentXmlContractV1, exportDocumentXml, exportXml, xmlContractV1} from "../src/xml.js";
import type {InterchangeOwner} from "../src/types.js";
import {all, parseXml} from "./docx_support.js";

const element = (type: string, children: unknown[], properties: Record<string, unknown> = {}) =>
  ({kind: "element", type, entityId: null, properties, children});

function fixture(children: unknown[]) {
  const root = element("breditor/document", children);
  const structuredJson = JSON.stringify({document: {root}});
  const owner = {
    supportsClipboardInterchange: () => true,
    validateClipboard: vi.fn((source: string) => {
      if (source !== structuredJson) throw Error("Unexpected native record");
      return {format: "breditor/rich-clipboard-transfer", formatVersion: 1, kind: "flow", structuredJson, plainText: ""} as const;
    }),
  } satisfies InterchangeOwner;
  return {owner, structuredJson};
}

describe("versioned XML export", () => {
  it("preserves scalar text, escapes markup, and reports XML-incompatible text", () => {
    const paragraph = element("breditor/paragraph", [
      {kind: "text", text: "日本 <&> '\t\n\r🙂\u0001\uFFFF", formats: []},
    ], {"example/property": {value: "\uFFFF&"}});
    const {owner, structuredJson} = fixture([paragraph]);
    const output = exportXml(owner, structuredJson);
    expect(owner.validateClipboard).toHaveBeenCalledWith(structuredJson);
    expect(output.ok).toBe(true);
    if (!output.ok) throw Error(output.error);
    expect(output.losses).toEqual([{code: "removed-content", count: 2, effect: "loss"}]);
    const parsed = parseXml(output.value);
    expect(parsed.attributes).toMatchObject({"xmlns:breditor": xmlContractV1.namespace, version: "1", kind: "flow"});
    expect(all(parsed, "breditor:value")[0]?.children).toEqual(["日本 <&> '\t\n\r🙂\uFFFD\uFFFD"]);
    expect(JSON.parse(String(all(parsed, "breditor:property")[0]?.children[0]))).toEqual({value: "\uFFFF&"});
  });

  it("replaces unpaired surrogates in text defensively (native strings cannot contain them)", () => {
    const paragraph = element("breditor/paragraph", [
      {kind: "text", text: "a\uD800b\uDC00c\uD83D\uDE00", formats: []},
    ]);
    const {owner, structuredJson} = fixture([paragraph]);
    const output = exportXml(owner, structuredJson);
    if (!output.ok) throw Error(output.error);
    expect(output.losses).toEqual([{code: "removed-content", count: 2, effect: "loss"}]);
    expect(all(parseXml(output.value), "breditor:value")[0]?.children).toEqual(["a\uFFFDb\uFFFDc\u{1F600}"]);
  });

  it("rejects inputs refused by the native owner or beyond the source limit", () => {
    const {owner} = fixture([]);
    expect(exportXml(owner, "{}")).toMatchObject({ok: false, error: "native-admission"});
    owner.validateClipboard.mockClear();
    expect(exportXml(owner, "x".repeat(interchangeLimits.sourceBytes + 1))).toMatchObject({ok: false, error: "resource-limit"});
    expect(owner.validateClipboard).not.toHaveBeenCalled();
  });

  it("rejects excessive output expansion without returning partial XML", () => {
    const root = element("breditor/paragraph", [
      {kind: "text", text: "&".repeat(900_000), formats: []},
    ]);
    const {owner, structuredJson} = fixture([root]);
    expect(exportXml(owner, structuredJson)).toEqual({ok: false, error: "resource-limit", losses: []});
  });

  it("exports native document identity and schema under the separate document namespace", () => {
    const document = {format:"breditor/document",formatVersion:2,schema:{name:'example/<&"',version:3},
      schemaFingerprint:`sha256:${"0".repeat(64)}`,root:element("breditor/document",[],{"breditor/document-id":"room<&"})};
    const documentJson=vi.fn(()=>JSON.stringify(document));
    const output=exportDocumentXml({documentJson});
    if(!output.ok)throw Error(output.error);
    expect(documentJson).toHaveBeenCalledTimes(1);
    const parsed=parseXml(output.value);
    expect(parsed.attributes).toEqual({"xmlns:breditor":documentXmlContractV1.namespace,version:"1",
      "document-format-version":"2","schema-name":document.schema.name,"schema-version":"3","schema-fingerprint":document.schemaFingerprint});
    expect(all(parsed,"breditor:property")[0]?.children).toEqual(['"room<&"']);
    expect(output.losses).toEqual([]);
    expect(exportDocumentXml({documentJson:()=>JSON.stringify({...document,schemaFingerprint:document.schemaFingerprint+"\n"})})).toMatchObject({ok:false,error:"native-admission"});
    expect(exportDocumentXml({documentJson:()=>JSON.stringify({document})})).toMatchObject({ok:false,error:"native-admission"});
  });
});
