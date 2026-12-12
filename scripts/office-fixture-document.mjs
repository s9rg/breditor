/**
 * The native document the Microsoft Office fixture scripts export and hand to Word
 * (scripts/capture-office-clipboard-fixtures.mjs, scripts/capture-word-docx-fixtures.mjs), and the image bytes
 * bound to it. Dependency-free so tests can rebuild the same source.
 */
import {deflateSync} from "node:zlib";

function crc32(bytes){let c=~0;for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=c>>>1^(c&1?0xedb88320:0);}return ~c>>>0;}
/** A 32×16 solid blue PNG: the fixture's chart image. */
export function png(){
  const chunk=(type,data)=>{const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length,0);out.write(type,4,"latin1");data.copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,8+data.length)),8+data.length);return out;};
  const header=Buffer.alloc(13);header.writeUInt32BE(32,0);header.writeUInt32BE(16,4);header[8]=8;header[9]=2;
  const rows=Buffer.alloc(16*(1+32*3));for(let y=0;y<16;y++)for(let x=0;x<32;x++)rows.set([26,95,180],y*(1+96)+1+3*x);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),chunk("IDAT",deflateSync(rows)),chunk("IEND",Buffer.alloc(0))]);
}
let ids=0;
const el=(type,properties={},children=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":`b${++ids}`,...Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v]))},children});
const t=(text,...formats)=>({kind:"text",text,formats});
const f=(type,properties={})=>({type,properties});
const p=(...children)=>el("paragraph",{},children);
const item=(...children)=>el("list-item",{},children);
/** The Word fixture: the word-native-office-paste catalog case's content. */
export function wordDocument(){
  ids=0;
  const columns=[{id:"c1",width:160},{id:"c2",width:120},{id:"c3",width:120}];
  const cell=(column,header,text)=>el("table-cell",{"column-id":column,header},[p(t(text))]);
  const rows=[["Region","Q1","Q2"],["North","1,200","1,350"],["South","950",""]].map((values,r)=>el("table-row",{"row-id":`r${r}`},columns.map((c,i)=>cell(c.id,r===0,values[i]))));
  return JSON.stringify({format:"breditor/document",formatVersion:2,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"word-fixture"},children:[
    el("heading",{level:1},[t("Quarterly field report")]),
    p(t("Mixed "),t("bold",f("breditor/strong")),t(", "),t("italic",f("breditor-inline/italic")),t(", "),t("underlined",f("breditor-inline/underline")),t(", "),t("red",f("breditor-inline/text-color",{"breditor-inline/rgb24":0xc00000})),t(" and "),t("a link",f("breditor-inline/link",{"breditor-inline/href":"https://example.org/report","breditor-inline/new-window":false})),t(".")),
    el("ordered-list",{"list-style":2},[item(p(t("Alpha item")),el("ordered-list",{"list-style":4},[item(p(t("First roman"))),item(p(t("Second roman")))])),item(p(t("Beta item")))]),
    p(t("Between the lists.")),
    el("ordered-list",{"list-style":2},[item(p(t("Restarted alpha")))]),
    el("table",{"table-id":"t1",columns,merges:[{id:"m1",lamport:"1",writer:"1",counter:"1",rows:["r0","r1","r2"],columns:["c1","c2","c3"],"first-row":"r0","last-row":"r0","first-column":"c2","last-column":"c3"}],"retracted-merges":[]},rows),
    el("image",{"asset-id":"chart","asset-generation":"g1","alt-text":"Regional chart","decorative":false,"image-id":"i1","image-href":"https://example.org/chart"},[p(t("Linked chart"))]),
    p(t("Closing paragraph.")),
  ]}});
}

/** The Word inline-formatting fixture: scripts, strike, highlight, colours, size and family in one paragraph each. */
export function wordInlineDocument(){
  ids=0;
  const sub=f("breditor-inline/subscript"),sup=f("breditor-inline/superscript");
  return JSON.stringify({format:"breditor/document",formatVersion:2,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"word-inline-fixture"},children:[
    p(t("Water is H"),t("2",sub),t("O and E = mc"),t("2",sup),t(".")),
    p(t("Footnote marker"),t("1",sup),t(" and index x"),t("i",sub),t(".")),
    p(t("Struck",f("breditor-inline/strike")),t(" and "),t("highlighted",f("breditor-inline/background-color",{"breditor-inline/rgb24":0xffff00})),t(" and "),t("blue on green",f("breditor-inline/text-color",{"breditor-inline/rgb24":0x1f4e79}),f("breditor-inline/background-color",{"breditor-inline/rgb24":0xc6efce})),t(".")),
    p(t("Large",f("breditor-inline/text-size",{"breditor-inline/pixels":24})),t(" and "),t("small",f("breditor-inline/text-size",{"breditor-inline/pixels":10})),t(" text.")),
    p(t("Arial",f("breditor-inline/font-family",{"breditor-inline/family":2})),t(", "),t("Times",f("breditor-inline/font-family",{"breditor-inline/family":3})),t(" and "),t("Courier",f("breditor-inline/font-family",{"breditor-inline/family":4})),t(".")),
  ]}});
}
