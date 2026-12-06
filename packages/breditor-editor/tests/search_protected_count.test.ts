// Protected-match counts on SDK search results (docs/RICH_SEARCH.md, hidden-content policy).
import {describe,expect,it,vi} from "vitest";
import {SharedSearchResults,type SharedNativeSearchResults} from "../../breditor-collaboration/src/search_results.js";
import type {RichSearchResults} from "../../breditor-experimental-rich-content/src/core.js";

const metadata=JSON.stringify({format:"breditor/rich-search-results",formatVersion:1,
 schema:{name:"breditor-editor/standard",version:4,fingerprint:`sha256:${"ab".repeat(32)}`},document:"room",
 count:"2",captureCount:"1",matches:[{block:"p",start:"0",end:"4"},{block:"p",start:"5",end:"9"}]});
const native=(count:string)=>{const raw={metadata_json:()=>metadata,navigate:vi.fn(()=>undefined),protected_count:vi.fn(()=>count),free:vi.fn()};return raw satisfies SharedNativeSearchResults;};

describe("shared search results: protected-match count",()=>{
 it("reads the native count while retained and refuses after disposal",()=>{
  const raw=native("1"),closed=vi.fn(),results=new SharedSearchResults({},raw,closed);
  expect(results.protectedCount()).toBe("1");expect(raw.protected_count).toHaveBeenCalledOnce();
  expect(results.metadata().count).toBe("2");
  results.dispose();
  expect(raw.free).toHaveBeenCalledOnce();expect(closed).toHaveBeenCalledOnce();
  expect(()=>results.protectedCount()).toThrow("disposed");
  // Frozen metadata survives disposal; the count is a native read and does not.
  expect(results.metadata().count).toBe("2");
 });
 it("is optional on the RichSearchResults interface, so host-implemented results stay valid",()=>{
  const host:RichSearchResults={metadata:()=>JSON.parse(metadata),navigate:()=>null,dispose:()=>{}};
  expect(host.protectedCount?.()).toBeUndefined();
  const sdk:RichSearchResults=new SharedSearchResults({},native("0"),()=>{});
  expect(sdk.protectedCount?.()).toBe("0");sdk.dispose();
 });
});
