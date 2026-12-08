import {describe,expect,it} from "vitest";
import {createEmailProfile,createRichInterchange,emailProfileFeatures,importHtmlPage,type InterchangeOwner} from "../src/index.js";
/** Email profile setup helper (docs/HTML_EMAIL.md#email-profile) over the parser-unit staging owner. */
function staging(){
  let reads=0;
  const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,
    admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
    validateClipboard(source){reads++;return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
  const adapter=createRichInterchange(owner);
  const transfer=(html:string)=>{const result=adapter.importHtml(html,{kind:"flow"});if(!result.ok)throw Error(result.error);return result.value.structuredJson;};
  return{owner,transfer,get reads(){return reads;}};
}
describe("email profile setup helper",()=>{
  it("publishes the default email capabilities without touching a document",()=>{
    const t=staging(),result=createEmailProfile();
    if(!result.ok)throw Error(JSON.stringify(result.diagnostics));
    const {profile}=result;
    expect(t.reads).toBe(0);
    expect(profile).toMatchObject({format:"breditor/email-profile",formatVersion:1,layout:{width:600,background:"#f4f4f5",contentBackground:"#ffffff"},exports:["fragment","page"]});
    expect(profile.features).toEqual(emailProfileFeatures);
    expect(profile.controls).toEqual(expect.arrayContaining(["bold","italic","link","heading","bullet","numbered","table","text-color","undo","redo"]));
    expect(profile.controls).not.toContain("font-family");
    expect(profile.safeStyles).toEqual(expect.arrayContaining(["color","background-color","font-size","text-align"]));
    expect(Object.isFrozen(profile)&&Object.isFrozen(profile.controls)).toBe(true);
  });
  it("sends a valid override to its control and its output policy",()=>{
    const t=staging(),result=createEmailProfile({preset:{width:640,preheader:"Inbox preview"},features:{fontFamily:true,textColor:false}});
    if(!result.ok)throw Error(JSON.stringify(result.diagnostics));
    const {profile}=result;
    expect(profile.layout).toEqual({width:640,background:"#f4f4f5",contentBackground:"#ffffff",preheader:"Inbox preview"});
    expect(profile.controls).toContain("font-family");expect(profile.controls).not.toContain("text-color");
    const source=t.transfer('<p style="text-align:center"><span style="color:#ff0000">Red</span> <span style="font-family:Georgia">serif</span></p>');
    const page=profile.exportHtml(t.owner,source,{title:"News",language:"en"});if(!page.ok)throw Error(page.error);
    expect(page.value).toContain("width:640px");expect(page.value).toContain("Inbox preview");
    expect(page.value).not.toContain("#ff0000");expect(page.losses).toEqual([{code:"unsupported-style",count:1,effect:"loss"}]);
    // The exact page re-imports with the profile's layout.
    const back=importHtmlPage(t.owner,page.value);if(!back.ok)throw Error(back.error);
    expect(back.value.email).toEqual(profile.layout);
    const fragment=profile.exportHtml(t.owner,source);if(!fragment.ok)throw Error(fragment.error);expect(fragment.value).not.toContain("<html");
  });
  it("reports a specific diagnostic for unsupported, unknown and invalid options",()=>{
    const result=createEmailProfile({features:{video:true,audio:false,sparkles:true,tables:"yes"} as unknown as Record<string,boolean>,preset:{width:100,margin:4} as never,colors:{} } as never);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map(d=>[d.code,d.path])).toEqual([
      ["unknown-option","colors"],["unsupported-feature","features.video"],["unknown-option","features.sparkles"],["invalid-value","features.tables"],["unknown-option","preset.margin"]]);
    expect(createEmailProfile({preset:{width:100}}).diagnostics).toEqual([{code:"invalid-value",path:"preset.width",message:"Expected an integer from 320 to 1200"}]);
    expect(createEmailProfile({features:{video:false}}).ok).toBe(true);
    expect(createEmailProfile(null as never).ok).toBe(false);
  });
});
