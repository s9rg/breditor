import {beforeEach,describe,expect,it,vi} from "vitest";
const create=vi.hoisted(()=>vi.fn());
vi.mock("@breditor/experimental-rich-content",()=>({createStandardRichInlinePresentationV1:create}));
const {createStartupPresentation,checkStartupRecoveryListener}=await import("../src/startup_presentation.js");
// The native catalog string is deterministic; a one-shot rejection models the JavaScriptCore numeric misread
// described in docs/WEBKIT_FAULT_RECOVERY.md.
const misread=()=>new TypeError("Rich inline presentation: invalid integer domain");
const presentation=Object.freeze({schema:{name:"s",version:1}});
beforeEach(()=>{create.mockReset();});
describe("rich startup presentation retry",()=>{
 it("validates once on the normal path and reports nothing",()=>{
  create.mockReturnValueOnce(presentation);const listener=vi.fn();
  expect(createStartupPresentation("{}",undefined,6,listener)).toBe(presentation);
  expect(create).toHaveBeenCalledOnce();expect(create).toHaveBeenCalledWith("{}",undefined,2);expect(listener).not.toHaveBeenCalled();
 });
 it("recovers a one-shot catalog rejection with one independent retry and reports it",()=>{
  create.mockImplementationOnce(()=>{throw misread();}).mockReturnValueOnce(presentation);const listener=vi.fn();
  expect(createStartupPresentation("{\"catalog\":1}",{recipes:[]},1,listener)).toBe(presentation);
  expect(create).toHaveBeenCalledTimes(2);expect(create.mock.calls[1]).toEqual(["{\"catalog\":1}",{recipes:[]},1]);
  expect(listener).toHaveBeenCalledOnce();
  const [recovery]=listener.mock.calls[0]!;expect(recovery).toEqual({kind:"engineBoundaryRetry",rejected:"rich_presentation.invalid_catalog"});expect(Object.isFrozen(recovery)).toBe(true);
 });
 it("throws the original rejection when the retry is rejected too",()=>{
  const first=misread();create.mockImplementationOnce(()=>{throw first;}).mockImplementationOnce(()=>{throw misread();});const listener=vi.fn();
  expect(()=>createStartupPresentation("{}",undefined,4,listener)).toThrow(first);
  expect(create).toHaveBeenCalledTimes(2);expect(listener).not.toHaveBeenCalled();
 });
 it("also retries the standard revision check exactly once",()=>{
  create.mockImplementationOnce(()=>{throw new TypeError("Standard inline V1 requires every exact revision-one format");}).mockReturnValueOnce(presentation);
  expect(createStartupPresentation("{}",undefined,2)).toBe(presentation);expect(create).toHaveBeenCalledTimes(2);
 });
 it("never retries other failures",()=>{
  for(const error of [new TypeError("linkPolicyVersion must be 1 or 2"),new Error("Rich inline presentation: invalid record"),new RangeError("x")]){
   create.mockReset();create.mockImplementationOnce(()=>{throw error;});
   expect(()=>createStartupPresentation("{}",undefined,3)).toThrow(error);expect(create).toHaveBeenCalledOnce();
  }
 });
 it("contains a throwing listener",()=>{
  create.mockImplementationOnce(()=>{throw misread();}).mockReturnValueOnce(presentation);
  expect(createStartupPresentation("{}",undefined,5,()=>{throw new Error("host listener");})).toBe(presentation);
 });
 it("admits only a function listener",()=>{
  expect(()=>checkStartupRecoveryListener(undefined)).not.toThrow();expect(()=>checkStartupRecoveryListener(()=>{})).not.toThrow();
  expect(()=>checkStartupRecoveryListener("x")).toThrow(/onStartupRecovery must be a function/u);
 });
});
