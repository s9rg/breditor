import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
/**
 * Legacy `<font color face size>` presentational hints (LibreOffice Writer's HTML export, Gmail and other mail
 * clients) through the parser-unit staging owner. docs/FONT_AND_COLOR_POLICY.md, "Producer interchange".
 */
function adapter(){
  const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}};
  return createRichInterchange(owner);
}
const texts=(node:any):any[]=>node.kind==="text"?[node]:(node.children??[]).flatMap(texts);
function runs(html:string){
  const result=adapter().importHtml(html);if(!result.ok)throw Error(result.error);
  const root=JSON.parse(result.value.structuredJson).document.root;
  return{runs:texts(root).map(run=>[run.text,Object.fromEntries(run.formats.map((f:any)=>[f.type.split("/")[1],Object.values(f.properties)[0]]))]),losses:result.losses};
}
describe("legacy <font> element",()=>{
  it("maps color, face and size like the matching CSS",()=>{
    const legacy=runs('<p><font color="#d92d20" face="serif" size="5">A</font><font color="175cd3" face="Arial, sans-serif">B</font><font face="Courier New">C</font></p>');
    const css=runs('<p><span style="color:#d92d20;font-family:serif;font-size:x-large">A</span><span style="color:#175cd3;font-family:&quot;Arial&quot;,sans-serif">B</span><span style="font-family:&quot;Courier New&quot;">C</span></p>');
    expect(legacy.runs).toEqual([["A",{"text-color":0xd92d20,"font-family":3,"text-size":24}],["B",{"text-color":0x175cd3,"font-family":2}],["C",{"font-family":4}]]);
    expect(legacy).toEqual(css);
  });
  it("reads every legacy size, relative sizes and clamping",()=>{
    const sizes=["1","2","3","4","5","6","7","0","9","+1","-1","+9","-9"," 4x"].map(size=>runs(`<p><font size="${size}">x</font></p>`).runs[0]![1]["text-size"]);
    // 3 is medium (16 px), which the importer keeps as an explicit size like CSS `font-size: medium`.
    expect(sizes).toEqual([10,13,16,18,24,32,48,10,48,18,13,48,10,18]);
    expect(runs('<p><font size="big">x</font></p>').runs[0]![1]).toEqual({});
  });
  it("lets the element's own style and inner elements override the hints",()=>{
    expect(runs('<p><font color="#ff0000" style="color:#00ff00">A</font><font color="#ff0000"><span style="color:#0000ff">B</span></font></p>').runs)
      .toEqual([["A",{"text-color":0x00ff00}],["B",{"text-color":0x0000ff}]]);
  });
  it("reports an unparseable color as an unsupported style, not an unknown attribute",()=>{
    const result=runs('<p><font color="not a color">A</font></p>');
    expect(result.runs).toEqual([["A",{}]]);
    expect(result.losses.map(l=>l.code)).not.toContain("unsupported-attribute");
  });
  it("matches what LibreOffice Writer's HTML export writes",()=>{
    expect(runs('<p><font color="#d92d20"><font face="serif">Red\nserif</font></font></p>').runs).toEqual([["Red serif",{"text-color":0xd92d20,"font-family":3}]]);
  });
});
