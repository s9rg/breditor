import {describe,expect,it} from "vitest";
import {createRichInterchange,exportEmailHtml,importHtmlPage,interchangeLimits,type InterchangeOwner} from "../src/index.js";
import {emailDecoration} from "../src/html_email.js";

/** Parser-unit staging owner with every V4 conversion capability. Native admission is covered by the rich-browser spec. */
function staging(){
  const owner:InterchangeOwner={
    supportsClipboardInterchange:()=>true,
    admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
    validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};},
    supportsListNumbering:()=>true,supportsTextLanguage:()=>true,supportsImageLinks:()=>true,supportsDetails:()=>true,supportsMentions:()=>true,
    supportsTableCaptions:()=>true,supportsPageBreaks:()=>true,supportsBookmarks:()=>true,
  };
  const options={resolveImage:({src}:{src:string})=>src.startsWith("https://cdn.example.test/")?{asset:src.slice(25),generation:"g1"}:undefined,
    exportImage:({asset}:{asset:string})=>`https://cdn.example.test/${asset}`};
  const adapter=createRichInterchange(owner,options);
  const transfer=(html:string)=>{const result=adapter.importHtml(html,{kind:"flow"});if(!result.ok)throw Error(result.error);expect(result.losses).toEqual([]);return result.value.structuredJson;};
  return{owner,adapter,options,transfer};
}
function value<T>(result:{ok:true;value:T}|{ok:false;error:string}):T{if(!result.ok)throw Error(result.error);return result.value;}

/** Representative content for every presentation the exporter writes. */
const rich='<h1 style="text-align:center">Monthly <em>news</em></h1>'+
  '<h3 id="bm-intro">Intro</h3>'+
  '<p style="text-align:start;line-height:150%;margin-inline-start:2em">Plain <strong>bold</strong> <u>under</u> <s>gone</s> x<sub>2</sub> y<sup>3</sup> '+
  '<span style="color:#cc0000">red</span> <span style="background-color:#ffff00">marked</span> <span style="font-size:20px">large</span> '+
  '<span style="font-family:serif">serif</span> <span style="font-family:system-ui">system</span> <span style="font-family:monospace">mono</span> '+
  '<code>inline()</code> <a href="https://example.test/a">link</a> <a href="https://example.test/b" target="_blank" rel="noopener noreferrer"><span style="color:#00aa00">green link</span></a> '+
  '<a href="#bm-intro">back</a> <span lang="fr">bonjour</span> <span class="breditor-mention" data-mention-kind="user" data-mention-id="u1">@Ada</span></p>'+
  '<p dir="rtl" style="text-align:end">שלום</p><p dir="auto">auto</p>'+
  '<blockquote><p>Quoted</p><p style="text-align:justify">Second</p></blockquote>'+
  '<pre><code class="language-ts">const x = 1;\n  return x;</code></pre>'+
  '<hr>'+
  '<ul><li><p>Bullet</p><ol type="a" start="3"><li><p>Nested</p></li></ol></li><li><p>Two</p></li></ul>'+
  '<ol reversed start="5" type="I"><li><p>Roman</p></li><li><p>Next</p></li></ol>'+
  '<ul><li><input type="checkbox" disabled checked><p>Done</p></li><li><input type="checkbox" disabled><p>Open</p></li></ul>'+
  '<details open><summary>More</summary><p>Hidden body</p></details>'+
  '<figure><a href="https://example.test/full"><img src="https://cdn.example.test/hero" alt="Hero" width="640" height="320"></a><figcaption><p>Caption</p></figcaption></figure>'+
  '<table><caption style="caption-side:bottom"><p>Totals</p></caption><colgroup><col width="120"><col width="200"><col width="80"></colgroup><tbody>'+
  '<tr><th><p>Name</p></th><th><p>Value</p></th><th><p>Note</p></th></tr>'+
  '<tr><td rowspan="2" colspan="2"><div data-breditor-cell-partition="1" data-breditor-cell-row="0" data-breditor-cell-column="0" data-breditor-cell-header="0"><p>Merged</p></div>'+
  '<div data-breditor-cell-partition="1" data-breditor-cell-row="0" data-breditor-cell-column="1" data-breditor-cell-header="0"><p></p></div>'+
  '<div data-breditor-cell-partition="1" data-breditor-cell-row="1" data-breditor-cell-column="0" data-breditor-cell-header="0"><p></p></div>'+
  '<div data-breditor-cell-partition="1" data-breditor-cell-row="1" data-breditor-cell-column="1" data-breditor-cell-header="0"><p>Hidden</p></div></td>'+
  '<td><p style="text-align:right">1</p></td></tr><tr><td><p>2</p></td></tr></tbody></table>'+
  '<div style="break-after:page;page-break-after:always"></div><p>After break</p>';

describe("email HTML export",()=>{
  it("writes every presentation as inline styles without stylesheets, scripts or handlers",()=>{
    const {owner,options,transfer}=staging(),html=value(exportEmailHtml(owner,transfer(rich),{exportImage:options.exportImage}));
    expect(html.startsWith('<div data-breditor-email="content" style="'+emailDecoration["div"]![0]+'">')).toBe(true);
    expect(html).not.toMatch(/<style|<script|<link|\son[a-z]+=|javascript:/i);
    // Classes stay only as semantic carriers (code language, mention entity), never for presentation.
    expect([...html.matchAll(/class="([^"]*)"/g)].map(m=>m[1])).toEqual(["breditor-mention","language-ts"]);
    for(const tag of ["p","h1","h3","blockquote","pre","code","hr","ul","ol","li","figure","img","figcaption","table","caption","td","th","a","details","summary","input"])
      expect(html,tag).toMatch(new RegExp(`<${tag}\\b[^>]*style="`));
    expect(html).toContain('<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px">');
    expect(html).toContain('<td rowspan="2" colspan="2" style="border:1px solid #d0d7de;');
    expect(html).toContain('<img src="https://cdn.example.test/hero" alt="Hero" width="640" height="320" style="display:block;max-width:100%;height:auto;border:0;width:640px">');
    expect(html).toContain(' type="a" style="margin:0 0 16px;padding:0 0 0 28px;list-style-type:lower-alpha">');
    expect(html).toContain(' reversed style="margin:0 0 16px;padding:0 0 0 28px;list-style-type:upper-roman">');
    // Logical alignment carries a physical fallback for clients without logical values.
    expect(html).toContain("white-space:pre-wrap;text-align:left;text-align:start;margin-left:2em;margin-inline-start:2em;line-height:150%");
    expect(html).toContain("white-space:pre-wrap;text-align:left;text-align:end;direction:rtl");
    expect(html).toContain("font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif");
    // An authored text color keeps precedence over the decorative link color.
    expect(html).toContain('<a href="https://example.test/b" target="_blank" rel="noopener noreferrer"><span style="color:#00aa00">green link</span></a>');
    expect(html).toContain('<a href="https://example.test/a" style="color:#0969da;text-decoration:underline">link</a>');
  });

  it("re-imports through importHtml with the same semantics and no notices",()=>{
    const {owner,adapter,options,transfer}=staging(),source=transfer(rich);
    const email=value(exportEmailHtml(owner,source,{exportImage:options.exportImage}));
    const again=adapter.importHtml(email);
    expect(again.losses).toEqual([]);
    const reimported=value(again).structuredJson;
    // The ordinary exporter is the canonical semantic projection: identical for both transfers.
    expect(value(adapter.exportHtml(reimported))).toBe(value(adapter.exportHtml(source)));
    expect(value(exportEmailHtml(owner,reimported,{exportImage:options.exportImage}))).toBe(email);
  });

  it("wraps the preset page and returns its metadata, preheader and geometry on page import",()=>{
    const {owner,adapter,options,transfer}=staging(),source=transfer(rich);
    const page={title:"News & notes",description:"Monthly",language:"en",direction:"ltr"} as const;
    const preset={width:640,background:"#EEF2F7",contentBackground:"#ffffff",preheader:"This month: <highlights> & more"};
    const html=value(exportEmailHtml(owner,source,{exportImage:options.exportImage,page,preset}));
    expect(html.startsWith('<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><meta name="color-scheme" content="light"><meta name="viewport" content="width=device-width, initial-scale=1">'+
      '<title>News &amp; notes</title><meta name="description" content="Monthly"></head><body style="margin:0;padding:0;background-color:#eef2f7">'+
      '<div data-breditor-email="preheader" style="display:none;max-height:0;overflow:hidden;mso-hide:all">This month: &lt;highlights&gt; &amp; more</div>'+
      '<table data-breditor-email="wrapper" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef2f7" style="background-color:#eef2f7"><tr><td align="center" style="padding:24px 12px">'+
      '<!--[if mso]><table role="presentation" width="640" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->'+
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:640px;background-color:#ffffff"><tr><td style="padding:24px;text-align:left"><div data-breditor-email="content"')).toBe(true);
    expect(html.endsWith("</div></td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>")).toBe(true);
    const imported=importHtmlPage(owner,html,options);
    expect(imported.losses).toEqual([]);
    const {metadata,body,email}=value(imported);
    expect(metadata).toEqual(page);
    expect(email).toEqual({width:640,background:"#eef2f7",contentBackground:"#ffffff",preheader:"This month: <highlights> & more"});
    expect(value(adapter.exportHtml(body.structuredJson))).toBe(value(adapter.exportHtml(source)));
    // Fragment import of a preset page keeps the body and ignores the host-only preset. (Fragment import
    // still inherits root `lang`/`dir` into the body, as for any page, so this page sets neither.)
    const fragment=adapter.importHtml(value(exportEmailHtml(owner,source,{exportImage:options.exportImage,page:{title:"T"},preset})));
    expect(fragment.losses).toEqual([]);
    expect(value(adapter.exportHtml(value(fragment).structuredJson))).toBe(value(adapter.exportHtml(source)));
    // Without a preset the page holds the content root directly; rtl pages align the column right.
    const plain=value(exportEmailHtml(owner,source,{exportImage:options.exportImage,page:{title:"T"}}));
    expect(plain).toMatch(/^<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light"><title>T<\/title><\/head><body><div data-breditor-email="content"/);
    const plainImport=importHtmlPage(owner,plain,options);
    expect(plainImport.losses).toEqual([]);
    expect(value(plainImport).email).toBeUndefined();
    // Only the exact light declaration of an email page is ours; another one, or one on a foreign page, is reported.
    const removed=[{code:"removed-content",count:1,effect:"loss"}];
    expect(importHtmlPage(owner,plain.replace('content="light"','content="dark"'),options).losses).toEqual(removed);
    expect(importHtmlPage(owner,'<html><head><meta name="color-scheme" content="light"><title>T</title></head><body><p>x</p></body></html>').losses).toEqual(removed);
    // A fragment has no head to carry it.
    expect(value(exportEmailHtml(owner,source,{exportImage:options.exportImage}))).not.toContain("color-scheme");
    expect(value(exportEmailHtml(owner,source,{page:{title:"T",direction:"rtl"},preset:{}}))).toContain('<td style="padding:24px;text-align:right">');
  });

  it("reports the same conversion notices as the other exporters",()=>{
    const {owner,transfer}=staging(),source=transfer('<figure><img src="https://cdn.example.test/hero" alt="Hero"></figure>');
    const missing=exportEmailHtml(owner,source);
    expect(missing.losses).toEqual([{code:"image-reference",count:1,effect:"loss"}]);
    expect(value(missing)).toContain('<p style="margin:0 0 16px;white-space:pre-wrap">Hero</p>');
    const inline=createRichInterchange(owner).importHtml("<b>Only</b> inline");
    const text=exportEmailHtml(owner,value(inline).structuredJson);
    expect(text.losses).toEqual([{code:"block-structure",count:1,effect:"loss"}]);
    expect(value(text)).toContain("<strong>Only</strong> inline</p>");
  });

  it("validates options, preset bounds and host text before native reads",()=>{
    let reads=0;
    const {owner:base,transfer}=staging(),source=transfer("<p>Body</p>");
    const owner:InterchangeOwner={...base,validateClipboard(json){reads++;return base.validateClipboard!(json);}};
    const refused=(options:unknown)=>exportEmailHtml(owner,source,options as never);
    expect(refused({inlineStyles:true})).toEqual({ok:false,error:"unsupported-content",losses:[]});
    expect(refused({preset:{}})).toEqual({ok:false,error:"unsupported-content",losses:[]});
    for(const preset of [{width:319},{width:1201},{width:600.5},{background:"red"},{contentBackground:"#fff"},{background:"#12345g"},{script:"x"}])
      expect(refused({page:{title:"T"},preset})).toEqual({ok:false,error:"unsupported-content",losses:[]});
    expect(refused({page:{title:"T"},preset:{preheader:"é".repeat(257)}})).toEqual({ok:false,error:"resource-limit",losses:[]});
    expect(refused({page:{title:"T",language:"x-private"}})).toEqual({ok:false,error:"unsupported-content",losses:[]});
    expect(reads).toBe(0);
    expect(refused({page:{title:"T"},preset:{width:320,preheader:"é".repeat(256)}}).ok).toBe(true);
    expect(reads).toBe(1);
  });

  it("leaves inexact or foreign markers to ordinary conversion and notices",()=>{
    const {adapter}=staging();
    // A tampered root style is not recognized: its marker and decorative CSS are reported.
    const tampered=adapter.importHtml('<div data-breditor-email="content" style="color:#000"><p style="margin:0 0 16px">x</p></div>');
    expect(tampered.losses).toEqual([{code:"unsupported-attribute",count:1,effect:"loss"},{code:"unsupported-style",count:1,effect:"loss"}]);
    // Only the fixed leading prefix is removed; other declarations convert normally.
    const root=`<div data-breditor-email="content" style="${emailDecoration["div"]![0]}">`;
    const extra=adapter.importHtml(root+'<p style="margin:0 0 16px;color:#123456;padding:3px">x</p></div>');
    expect(extra.losses).toEqual([{code:"unsupported-style",count:1,effect:"loss"}]);
    const run=JSON.parse(value(extra).structuredJson).document.root.children[0].children[0];
    expect(run.formats).toEqual([{type:"breditor-inline/text-color",properties:{"breditor-inline/rgb24":0x123456}}]);
    // A wrapper whose shape differs converts as an ordinary layout table.
    const wrapper=adapter.importHtml('<table data-breditor-email="wrapper" bgcolor="#ffffff"><tr><td><p>x</p></td><td>y</td></tr></table>');
    expect(JSON.parse(value(wrapper).structuredJson).document.root.children[0].type).toBe("breditor/table");
    expect(wrapper.losses.map(n=>n.code)).toContain("unsupported-attribute");
  });

  it("imports edited preset wrappers as ordinary HTML and preserves their admitted presentation",()=>{
    const {owner,transfer}=staging(),source=transfer("<p>Newsletter body</p>");
    const editor={...owner,supportsLayoutTables:()=>true,supportsTablePresentation:()=>true,supportsHtmlComments:()=>true};
    const adapter=createRichInterchange(editor);
    const page={title:"Newsletter",language:"en"},html=value(exportEmailHtml(editor,source,{page,preset:{}}));
    const edits=[
      ["content cell alignment",'style="padding:24px;text-align:left"','style="padding:24px;text-align:center"'],
      ["table width",'style="width:100%;max-width:600px;','style="width:100%;max-width:540px;'],
      ["fixed table width",'style="width:100%;max-width:600px;','style="width:600px;max-width:100%;'],
      ["Outlook column width",'<table role="presentation" width="600" align="center"','<table role="presentation" width="540" align="center"'],
      ["missing Outlook column",'<!--[if mso]></td></tr></table><![endif]-->',''],
      ["outer cell direction",'<td align="center"','<td dir="rtl" align="center"'],
      ["row styling",'<tr><td align="center"','<tr style="color:#123456"><td align="center"'],
      ["comment",'<tr><td align="center"','<tr><!-- editorial note --><td align="center"'],
      ["content root style",`style="${emailDecoration["div"]![0]}"`,'style="color:#123456"'],
    ] as const;
    for(const [label,before,after] of edits){
      const edited=html.replace(before,after);
      expect(edited,label).not.toBe(html);
      const ordinary=edited.replace(/ data-breditor-email="(?:wrapper|content)"/gu,"");
      const imported=importHtmlPage(editor,edited),body=value(imported).body;
      expect(value(imported).email,label).toBeUndefined();
      expect(value(imported).metadata,label).toEqual(page);
      expect(body.structuredJson,label).toBe(value(importHtmlPage(editor,ordinary)).body.structuredJson);
      expect(body.structuredJson,label).toContain("Newsletter body");
      expect(imported.losses.some(notice=>notice.code==="unsupported-attribute"),label).toBe(true);
      const fragment=adapter.importHtml(edited,{kind:"flow"});
      expect(value(fragment).structuredJson,label).toBe(value(adapter.importHtml(ordinary,{kind:"flow"})).structuredJson);
    }
  });

  it("treats an oversized or invalid preheader as inexact instead of failing the import",()=>{
    const {owner,adapter,options,transfer}=staging(),source=transfer("<p>Body</p>");
    const html=value(exportEmailHtml(owner,source,{page:{title:"T"},preset:{preheader:"Short"}}));
    for(const replacement of ["é".repeat(257),"bold <b>child</b>"]){
      const edited=html.replace(">Short<",`>${replacement}<`);
      expect(edited).not.toBe(html);
      // The wrapper stays exact; the preheader converts as an ordinary hidden element with a notice.
      for(const result of [importHtmlPage(owner,edited,options),adapter.importHtml(edited)])
        expect(result.losses).toEqual([{code:"removed-content",count:1,effect:"loss"}]);
      const {email,body}=value(importHtmlPage(owner,edited,options));
      expect(email).toEqual({width:600,background:"#f4f4f5",contentBackground:"#ffffff"});
      expect(value(adapter.exportHtml(body.structuredJson))).toBe(value(adapter.exportHtml(source)));
    }
  });
});

describe("email HTML direction",()=>{
  const blocks='<p style="text-align:start">s</p><p style="text-align:end">e</p><p dir="ltr" style="text-align:start">l</p>'+
    '<p dir="rtl" style="text-align:start">r</p><p dir="auto" style="text-align:end">a</p><p style="text-align:center">c</p>';
  const p=(text:string,semantic:string,dir="")=>`<p style="margin:0 0 16px;white-space:pre-wrap;${semantic}"${dir}>${text}</p>`;
  // Blocks with their own direction are the same on every page; `dir` repeats an explicit ltr/rtl.
  const explicit=p("l","text-align:left;text-align:start;direction:ltr",' dir="ltr"')+p("r","text-align:right;text-align:start;direction:rtl",' dir="rtl"')+
    p("a","text-align:end",' dir="auto"')+p("c","text-align:center");
  const cases=[
    // No page and an ltr page: inherited start is left and end is right.
    {page:undefined,root:"",body:p("s","text-align:left;text-align:start")+p("e","text-align:right;text-align:end")},
    {page:"ltr",root:' dir="ltr"',body:p("s","text-align:left;text-align:start")+p("e","text-align:right;text-align:end")},
    // An rtl page flips the inherited fallback.
    {page:"rtl",root:' dir="rtl"',body:p("s","text-align:right;text-align:start")+p("e","text-align:left;text-align:end")},
    // An auto page is resolved only by the client, so inheriting blocks get no physical fallback.
    {page:"auto",root:' dir="auto"',body:p("s","text-align:start")+p("e","text-align:end")},
  ] as const;

  it("repeats an indent as a physical margin on its start side, and re-imports exactly",()=>{
    const {owner,adapter,options,transfer}=staging();
    const source=transfer('<p style="margin-inline-start:2em">i</p><p dir="rtl" style="margin-inline-start:4em">r</p><p dir="ltr" style="margin-inline-start:2em">l</p>'+
      '<p dir="auto" style="margin-inline-start:2em">a</p>');
    const expected={
      ltr:p("i","margin-left:2em;margin-inline-start:2em"),
      rtl:p("i","margin-right:2em;margin-inline-start:2em"),
      // An auto page is resolved only by the client, so an inheriting block gets no physical margin.
      auto:p("i","margin-inline-start:2em"),
    } as const;
    for(const direction of ["ltr","rtl","auto"] as const){
      const metadata={title:"T",direction},html=value(exportEmailHtml(owner,source,{page:metadata,preset:{}}));
      // Gmail drops `margin-inline-start`; the physical margin keeps the indent there.
      expect(html).toContain(expected[direction]+p("r","direction:rtl;text-align:right;margin-right:4em;margin-inline-start:4em",' dir="rtl"')+
        p("l","direction:ltr;text-align:left;margin-left:2em;margin-inline-start:2em",' dir="ltr"')+p("a","margin-inline-start:2em",' dir="auto"'));
      const imported=importHtmlPage(owner,html,options);
      expect(imported.losses).toEqual([]);
      const reimported=value(imported).body.structuredJson;
      expect(value(adapter.exportHtml(reimported))).toBe(value(adapter.exportHtml(source)));
      expect(value(exportEmailHtml(owner,reimported,{page:metadata,preset:{}}))).toBe(html);
    }
    // Outside an exact email root a physical margin is an ordinary unsupported style.
    expect(adapter.importHtml('<p style="margin-left:2em;margin-inline-start:2em">x</p>',{kind:"flow"}).losses.length).toBeGreaterThan(0);
  });

  it("aligns a block with its own direction and no alignment to its own start, and re-imports exactly",()=>{
    const {owner,adapter,options,transfer}=staging();
    const source=transfer('<p dir="ltr">l</p><p dir="rtl">r</p><h2 dir="ltr">h</h2><p dir="ltr" style="text-align:end">e</p><p dir="ltr" style="line-height:150%">s</p>'+
      '<table><tbody><tr><td><p dir="rtl">c</p></td></tr></tbody></table>');
    for(const direction of ["rtl","ltr"] as const){
      const metadata={title:"T",direction},html=value(exportEmailHtml(owner,source,{page:metadata,preset:{}}));
      expect(html).toContain(p("l","direction:ltr;text-align:left",' dir="ltr"')+p("r","direction:rtl;text-align:right",' dir="rtl"')+
        '<h2 style="margin:0 0 12px;font-size:26px;line-height:1.25;font-weight:bold;white-space:pre-wrap;direction:ltr;text-align:left" dir="ltr">h</h2>'+
        // Explicit alignment wins and gets no own-start fallback.
        p("e","text-align:right;text-align:end;direction:ltr",' dir="ltr"')+p("s","direction:ltr;text-align:left;line-height:150%",' dir="ltr"'));
      expect(html).toContain('<p style="margin:0;white-space:pre-wrap;direction:rtl;text-align:right" dir="rtl">c</p>');
      const imported=importHtmlPage(owner,html,options);
      expect(imported.losses).toEqual([]);
      const reimported=value(imported).body.structuredJson;
      expect(value(adapter.exportHtml(reimported))).toBe(value(adapter.exportHtml(source)));
      expect(value(exportEmailHtml(owner,reimported,{page:metadata,preset:{}}))).toBe(html);
    }
    // Outside an exact email root the same declaration is an ordinary authored alignment.
    const ordinary=adapter.importHtml('<p dir="ltr" style="white-space:pre-wrap;direction:ltr;text-align:left">x</p>',{kind:"flow"});
    expect(value(adapter.exportHtml(value(ordinary).structuredJson))).toContain("text-align:left");
  });

  for(const {page,root,body} of cases)it(`writes physical alignment fallbacks for ${page??"a fragment"} and re-imports exactly`,()=>{
    const {owner,adapter,options,transfer}=staging(),source=transfer(blocks);
    const metadata=page===undefined?undefined:{title:"T",direction:page};
    const html=value(exportEmailHtml(owner,source,metadata?{page:metadata}:{}));
    const contentRoot=`<div data-breditor-email="content" style="${emailDecoration["div"]![0]}"${root}>`;
    expect(html).toContain(contentRoot+body+explicit+"</div>");
    if(metadata){
      const imported=importHtmlPage(owner,html,options);
      expect(imported.losses).toEqual([]);
      expect(value(imported).metadata).toEqual(metadata);
      const reimported=value(imported).body.structuredJson;
      expect(value(adapter.exportHtml(reimported))).toBe(value(adapter.exportHtml(source)));
      expect(value(exportEmailHtml(owner,reimported,{page:metadata}))).toBe(html);
      // The preset keeps the same blocks; its column alignment follows the page direction.
      const preset=value(exportEmailHtml(owner,source,{page:metadata,preset:{}}));
      expect(preset).toContain(`<td style="padding:24px;text-align:${page==="rtl"?"right":"left"}">`+contentRoot+body);
      const again=importHtmlPage(owner,preset,options);
      expect(again.losses).toEqual([]);
      expect(value(adapter.exportHtml(value(again).body.structuredJson))).toBe(value(adapter.exportHtml(source)));
    }else{
      const again=adapter.importHtml(html);
      expect(again.losses).toEqual([]);
      expect(value(exportEmailHtml(owner,value(again).structuredJson))).toBe(html);
    }
  });

  it("recognizes a content root dir only when it repeats the page dir",()=>{
    const {owner,options,transfer}=staging(),source=transfer("<p>x</p>");
    const html=value(exportEmailHtml(owner,source,{page:{title:"T",direction:"rtl"}}));
    const fixed=`style="${emailDecoration["div"]![0]}"`,exactRoot=`<div data-breditor-email="content" ${fixed} dir="rtl">`;
    expect(html).toContain(exactRoot);
    /** The imported paragraph's own direction (the page dir becomes host metadata, not a block property). */
    const direction=(page:string)=>{
      const result=importHtmlPage(owner,page,options);
      return {losses:[...result.losses].sort((a,b)=>a.code.localeCompare(b.code)),direction:JSON.parse(value(result).body.structuredJson).document.root.children[0].properties["breditor/block-direction"]};
    };
    // Exact: the root dir repeats the page dir, so removing it loses nothing and nothing is reported.
    expect(direction(html)).toEqual({losses:[],direction:undefined});
    // Inexact roots are not stripped: they convert as ordinary HTML, so the marker (unsupported-attribute)
    // fixed root style (unsupported-style) and the page's color-scheme tag (removed-content) are reported, and the root's own dir is kept.
    const ordinary=(dirNotices:number)=>[{code:"removed-content",count:1,effect:"loss"},{code:"style-approximation",count:1,effect:"loss"},
      {code:"unsupported-attribute",count:1+dirNotices,effect:"loss"},{code:"unsupported-style",count:1,effect:"loss"}];
    const kept=[
      // The page dir disagrees with the root dir.
      html.replace('<html dir="rtl">','<html dir="ltr">'),
      // An ancestor between <html> and the root carries its own dir.
      html.replace(exactRoot,'<div dir="ltr">'+exactRoot).replace("</div></body>","</div></div></body>"),
    ];
    for(const page of kept){
      expect(page).not.toBe(html);
      // The root's rtl survives as the paragraph's block direction (rtl = 2).
      expect(direction(page)).toEqual({losses:ordinary(0),direction:2});
    }
    // A case variant or an invalid value on both elements is never exact: the root dir is not removed
    // silently but reaches ordinary conversion. `dir` values are ASCII case-insensitive, so `RTL` is kept as
    // the paragraph's rtl; an invalid value is reported as an unsupported attribute value.
    // (An invalid page dir is also reported once by page metadata; `RTL` is page metadata `rtl`.)
    for(const [variant,notices,kept] of [["RTL",0,2],["sideways",2,undefined]] as const){
      const page=html.replace('<html dir="rtl">',`<html dir="${variant}">`).replace(exactRoot,exactRoot.replace('dir="rtl"',`dir="${variant}"`));
      expect(page).not.toBe(html);
      expect(direction(page)).toEqual({losses:ordinary(notices),direction:kept});
    }
  });

  it("recognizes a preset from the older writer that put RTL only on the page",()=>{
    const {owner,adapter,transfer}=staging(),source=transfer("<p>Newsletter body</p>");
    const page={title:"Newsletter",direction:"rtl"} as const;
    const html=value(exportEmailHtml(owner,source,{page,preset:{}}));
    const style=`style="${emailDecoration["div"]![0]}"`;
    const legacy=html.replace(`${style} dir="rtl"`,style);
    expect(legacy).not.toBe(html);
    const imported=importHtmlPage(owner,legacy);
    expect(imported.losses).toEqual([]);
    expect(value(imported).metadata).toEqual(page);
    expect(value(imported).email).toEqual({width:600,background:"#f4f4f5",contentBackground:"#ffffff"});
    expect(value(adapter.exportHtml(value(imported).body.structuredJson))).toBe(value(adapter.exportHtml(source)));
  });
});

describe("email HTML depth",()=>{
  const nested=(levels:number)=>"<blockquote>".repeat(levels)+"<p>x</p>"+"</blockquote>".repeat(levels);

  it("fails deeply nested email markup with resource-limit instead of recursing",()=>{
    const {owner,adapter,options,transfer}=staging();
    const root=`<div data-breditor-email="content" style="${emailDecoration["div"]![0]}">`;
    const page=value(exportEmailHtml(owner,transfer("<p>x</p>"),{page:{title:"T"},preset:{}}));
    expect(page.match(/<p /g)).toHaveLength(1);
    for(const levels of [interchangeLimits.depth,5000,100000]){
      expect(adapter.importHtml(root+nested(levels)+"</div>")).toMatchObject({ok:false,error:"resource-limit"});
      const deep=page.replace("<p ","<blockquote>".repeat(levels)+"<p ").replace("</p>","</p>"+"</blockquote>".repeat(levels));
      expect(importHtmlPage(owner,deep,options)).toMatchObject({ok:false,error:"resource-limit"});
      expect(adapter.importHtml(deep)).toMatchObject({ok:false,error:"resource-limit"});
    }
  });

  it("fails resource-limit on export when output would exceed the import depth bound",()=>{
    const {owner,adapter,options}=staging();
    const deepest:Record<string,number>={};
    for(let levels=30;levels<=interchangeLimits.depth;levels++){
      const imported=adapter.importHtml(nested(levels));
      if(!imported.ok){expect(imported.error).toBe("resource-limit");continue;}
      const source=imported.value.structuredJson;
      // Ordinary export of the same content is unchanged by the email bound.
      expect(adapter.exportHtml(source).ok).toBe(true);
      for(const [name,choice] of [["fragment",{}],["preset",{page:{title:"T"},preset:{}}]] as const){
        const result=exportEmailHtml(owner,source,choice);
        if(!result.ok){expect(result.error).toBe("resource-limit");continue;}
        deepest[name]=levels;
        const again=name==="fragment"?adapter.importHtml(result.value):importHtmlPage(owner,result.value,options);
        expect(again.ok,`${name} ${levels}`).toBe(true);
        expect(again.losses).toEqual([]);
      }
    }
    // The text under N quotes sits at N+4 in ordinary HTML (`<html><body>`, quotes, `<p>`), one level
    // deeper under the email content root and eight more under the preset tables.
    expect(adapter.importHtml(nested(interchangeLimits.depth-4)).ok).toBe(true);
    expect(deepest).toEqual({fragment:interchangeLimits.depth-5,preset:interchangeLimits.depth-13});
  });
});

describe("email HTML wide tables",()=>{
  const cols=(widths:readonly number[])=>`<colgroup>${widths.map(width=>`<col width="${width}">`).join("")}</colgroup>`;
  const row=(cells:number,text:(c:number)=>string)=>`<tr>${Array.from({length:cells},(_,c)=>`<td><p>${text(c)}</p></td>`).join("")}</tr>`;
  const wide=`<table>${cols(Array(8).fill(200))}<tbody><tr>${Array.from({length:8},(_,c)=>`<th><p>H${c}</p></th>`).join("")}</tr>${row(8,c=>`Cell ${c}`)}</tbody></table>`;
  const fluidTable=(total:number,semantic="")=>`<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px;width:100%;table-layout:fixed;max-width:${total}px${semantic}">`;
  const cell=`border:1px solid #d0d7de;padding:6px 8px;vertical-align:top;text-align:left`,wrap="word-break:break-word;overflow-wrap:anywhere;padding:clamp(2px,1vw,6px) clamp(2px,1vw,8px);font-size:clamp(12px,3.4vw,16px)";
  /** Export, re-import (fragment and page) and re-export: exact both ways, without notices. */
  function roundTrip(html:string,preset:Record<string,unknown>={}){
    // Nested tables need the V6 layout-table capability.
    const staged=staging(),options=staged.options,owner={...staged.owner,supportsLayoutTables:()=>true},adapter=createRichInterchange(owner,options);
    const admitted=adapter.importHtml(html,{kind:"flow"});expect(admitted.losses).toEqual([]);
    const source=value(admitted).structuredJson;
    const fragment=value(exportEmailHtml(owner,source,{exportImage:options.exportImage}));
    const again=adapter.importHtml(fragment);
    expect(again.losses).toEqual([]);
    expect(value(adapter.exportHtml(value(again).structuredJson))).toBe(value(adapter.exportHtml(source)));
    expect(value(exportEmailHtml(owner,value(again).structuredJson,{exportImage:options.exportImage}))).toBe(fragment);
    const page=value(exportEmailHtml(owner,source,{exportImage:options.exportImage,page:{title:"T"},preset}));
    const imported=importHtmlPage(owner,page,options);
    expect(imported.losses).toEqual([]);
    const {body,email}=value(imported);
    expect(value(adapter.exportHtml(body.structuredJson))).toBe(value(adapter.exportHtml(source)));
    expect(value(exportEmailHtml(owner,body.structuredJson,{exportImage:options.exportImage,page:{title:"T"},preset:email!}))).toBe(page);
    return {fragment,page};
  }

  it("writes a table wider than the content column fluid, with percentage columns and wrapping cells",()=>{
    const {fragment,page}=roundTrip(wide);
    for(const html of [fragment,page]){
      expect(html).toContain(fluidTable(1600)+"<colgroup>"+'<col width="200" style="width:12.5%">'.repeat(8)+"</colgroup>");
      expect(html).toContain(`<th style="${cell};font-weight:bold;background-color:#f6f8fa;${wrap}">`);
      expect(html).toContain(`<td style="${cell};${wrap}">`);
    }
    // Uneven widths keep at most four decimals; the importer recomputes them from the pixel widths.
    const uneven=roundTrip(`<table>${cols([300,333,1000])}<tbody>${row(3,c=>`${c}`)}</tbody></table>`).fragment;
    expect(uneven).toContain(fluidTable(1633)+'<colgroup><col width="300" style="width:18.3711%"><col width="333" style="width:20.3919%"><col width="1000" style="width:61.237%">');
  });

  it("leaves a table that fits the content column unchanged, and follows the preset width",()=>{
    const narrow=`<table>${cols([120,200,80])}<tbody>${row(3,c=>`N${c}`)}</tbody></table>`;
    const ordinary='<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px"><colgroup><col width="120"><col width="200"><col width="80"></colgroup>';
    const {fragment,page}=roundTrip(narrow);
    for(const html of [fragment,page]){expect(html).toContain(ordinary);expect(html).toContain(`<td style="${cell}">`);expect(html).not.toContain(wrap);}
    // A 400 px preset leaves a 352 px content column, so the same 400 px table is fluid there.
    const small=roundTrip(narrow,{width:400}).page;
    expect(small).toContain(fluidTable(400)+'<colgroup><col width="120" style="width:30%"><col width="200" style="width:50%"><col width="80" style="width:20%">');
    // Exactly the column width still fits.
    expect(roundTrip(`<table>${cols([276,276])}<tbody>${row(2,c=>`${c}`)}</tbody></table>`).fragment).toContain(ordinary.slice(0,ordinary.indexOf("<colgroup>")));
  });

  it("keeps merged cells exact in a fluid table",()=>{
    const part=(r:number,c:number,text:string)=>`<div data-breditor-cell-partition="1" data-breditor-cell-row="${r}" data-breditor-cell-column="${c}" data-breditor-cell-header="0"><p>${text}</p></div>`;
    const merged=`<table>${cols([240,240,240])}<tbody><tr><td rowspan="2" colspan="2">${part(0,0,"Merged")}${part(0,1,"")}${part(1,0,"")}${part(1,1,"Hidden")}</td><td><p>A</p></td></tr>`+
      `<tr><td><p>B</p></td></tr>${row(3,c=>`R${c}`)}</tbody></table>`;
    const {fragment}=roundTrip(merged);
    expect(fragment).toContain(fluidTable(720));
    expect(fragment).toContain(`<td rowspan="2" colspan="2" style="${cell};${wrap}">`);
  });

  it("writes every table nested in a fluid table fluid, and nested content stays exact",()=>{
    const inner=`<table>${cols([100,100])}<tbody>${row(2,c=>`Inner ${c}`)}</tbody></table>`;
    const nested=`<table><caption><p>Wide caption</p></caption>${cols([400,400])}<tbody><tr><td>${inner}<p>After inner</p></td>`+
      `<td><ul><li><p>Item</p></li></ul><figure><img src="https://cdn.example.test/hero" alt="Hero" width="640" height="320"></figure><pre><code>long_line()</code></pre></td></tr></tbody></table>`+
      `<p>Between</p>${inner}`;
    const {fragment}=roundTrip(nested);
    expect(fragment).toContain(fluidTable(800));
    expect(fragment).toContain(fluidTable(200)+'<colgroup><col width="100" style="width:50%"><col width="100" style="width:50%">');
    // The same 200 px table outside the fluid one keeps its ordinary form.
    expect(fragment).toContain('<p style="margin:0 0 16px;white-space:pre-wrap">Between</p><table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px"><colgroup><col width="100"><col width="100">');
  });

  it("keeps table presentation after the fluid form and re-imports it exactly",()=>{
    const {owner}=staging(),editor={...owner,supportsTablePresentation:()=>true,supportsLayoutTables:()=>true},adapter=createRichInterchange(editor);
    const source=value(adapter.importHtml(`<table style="width:100%;background-color:#dbe8fb">${cols([400,400])}<tbody>${row(2,c=>`${c}`)}</tbody></table>`,{kind:"flow"})).structuredJson;
    const html=value(exportEmailHtml(editor,source));
    expect(html).toContain(fluidTable(800,";background-color:#dbe8fb;width:100%"));
    // A wide layout table is fluid too, with `border="0"`.
    const layout=value(adapter.importHtml(`<table role="presentation">${cols([400,400])}<tbody>${row(2,c=>`L${c}`)}</tbody></table>`,{kind:"flow"})).structuredJson;
    expect(value(exportEmailHtml(editor,layout))).toContain('<table role="presentation" border="0" cellpadding="6" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px;width:100%;table-layout:fixed;max-width:800px">');
    const again=adapter.importHtml(html,{kind:"flow"});
    expect(again.losses).toEqual([]);
    expect(value(adapter.exportHtml(value(again).structuredJson))).toBe(value(adapter.exportHtml(source)));
  });

  it("round-trips a layout table's border=\"0\" and a data table's border=\"1\" without notices",()=>{
    const layout=`<table role="presentation">${cols([120,200])}<tbody>${row(2,c=>`L${c}`)}</tbody></table>`;
    const data=`<table>${cols([120,200])}<tbody>${row(2,c=>`D${c}`)}</tbody></table>`;
    // Narrow and wide (fluid), as fragment and preset page; `roundTrip` asserts no notices and exact re-export.
    for(const [html,legacy] of [[layout,'<table role="presentation" border="0" cellpadding="6" cellspacing="0" style="'],[data,'<table border="1" cellpadding="6" cellspacing="0" style="']] as const){
      for(const source of [html,html.replace(cols([120,200]),cols([400,400]))]){
        const {fragment,page}=roundTrip(source);
        expect(fragment).toContain(legacy);expect(page).toContain(legacy);
      }
    }
    const {owner}=staging(),editor={...owner,supportsLayoutTables:()=>true},adapter=createRichInterchange(editor);
    const transfer=value(adapter.importHtml(layout,{kind:"flow"})).structuredJson,email=value(exportEmailHtml(editor,transfer));
    const back=adapter.importHtml(email);
    expect(back.losses).toEqual([]);
    expect(JSON.parse(value(back).structuredJson).document.root.children[0].properties["breditor/table-role"]).toBe(2);
    // A layout table edited to draw a grid is not this library's form: ordinary conversion reports the legacy attributes.
    const edited=adapter.importHtml(email.replace('role="presentation" border="0"','role="presentation" border="1"'));
    expect(edited.losses.map(notice=>notice.code)).toContain("unsupported-attribute");
  });

  it("draws no grid line on a layout table's cells and re-imports them without notices",()=>{
    const {owner}=staging(),editor={...owner,supportsLayoutTables:()=>true},adapter=createRichInterchange(editor);
    const ordinary="padding:6px 8px;vertical-align:top;text-align:left",fluid=`${ordinary};word-break:break-word;overflow-wrap:anywhere;padding:clamp(2px,1vw,6px) clamp(2px,1vw,8px);font-size:clamp(12px,3.4vw,16px)`;
    expect([emailDecoration["td"]![2],emailDecoration["td"]![3]]).toEqual([ordinary,fluid]);
    for(const [widths,cell] of [[[120,200],ordinary],[[400,400],fluid]] as const){
      const layout=value(adapter.importHtml(`<table role="presentation">${cols([...widths])}<tbody>${row(2,c=>`L${c}`)}</tbody></table>`,{kind:"flow"})).structuredJson;
      const email=value(exportEmailHtml(editor,layout));
      expect(email).toContain(`<td style="${cell}"><p style="margin:0;white-space:pre-wrap">L0</p></td>`);
      expect(email).not.toContain("border:1px");
      const back=adapter.importHtml(email);
      expect(back.losses).toEqual([]);
      expect(value(exportEmailHtml(editor,value(back).structuredJson))).toBe(email);
    }
    // A data table keeps its grid line.
    const data=value(adapter.importHtml(`<table>${cols([120,200])}<tbody>${row(2,c=>`D${c}`)}</tbody></table>`,{kind:"flow"})).structuredJson;
    expect(value(exportEmailHtml(editor,data))).toContain('<td style="border:1px solid #d0d7de;padding:6px 8px;vertical-align:top;text-align:left">');
  });

  it("repeats a known image width as CSS pixels and reads it back from the attribute form",()=>{
    const {owner,adapter,options,transfer}=staging();
    const image=(size:string)=>transfer(`<figure><img src="https://cdn.example.test/dot" alt="Dot"${size}></figure>`);
    const sized=value(exportEmailHtml(owner,image(' width="64" height="64"'),{exportImage:options.exportImage}));
    expect(sized).toContain('<img src="https://cdn.example.test/dot" alt="Dot" width="64" height="64" style="display:block;max-width:100%;height:auto;border:0;width:64px">');
    const back=adapter.importHtml(sized);
    expect(back.losses).toEqual([]);
    const props=JSON.parse(value(back).structuredJson).document.root.children[0].properties;
    expect([props["breditor/width"],props["breditor/height"]]).toEqual([64,64]);
    expect(value(exportEmailHtml(owner,value(back).structuredJson,{exportImage:options.exportImage}))).toBe(sized);
    // Without a known size the style is the fixed decoration alone.
    expect(value(exportEmailHtml(owner,image(""),{exportImage:options.exportImage}))).toContain('alt="Dot" style="display:block;max-width:100%;height:auto;border:0">');
    // A CSS width that differs from the attribute is not this library's form: ordinary conversion reads the CSS width.
    const edited=adapter.importHtml(sized.replace("width:64px","width:80px"));
    expect(edited.ok).toBe(true);
    expect(JSON.parse(value(edited).structuredJson).document.root.children[0].properties["breditor/width"]).toBe(80);
  });

  it("accepts a received table border that parses as zero silently, as if it were absent",()=>{
    const {adapter}=staging(),codes=(html:string)=>{const result=adapter.importHtml(html);expect(result.ok).toBe(true);return result.losses.map(notice=>notice.code);};
    const table=(attributes:string)=>`<table${attributes}><tbody><tr><td><p>x</p></td></tr></tbody></table>`;
    for(const zero of [""," border=\"0\""," border=\" 0\""," border=\"00\""," border=\"+0\""," border=\"0px\""," border=0"])expect(codes(table(zero)),zero).toEqual([]);
    // A visible border (HTML draws 1 px for an empty or unparsable value) is still reported.
    for(const visible of [" border=\"1\""," border=\"01\""," border=\"2\""," border=\"\""," border"," border=\"none\""])expect(codes(table(visible)),visible).toEqual(["unsupported-attribute"]);
    // Only on a table: a zero border on an image is still an unsupported attribute.
    expect(codes('<p><img src="https://cdn.example.test/hero" alt="Hero" border="0"></p>')).toContain("unsupported-attribute");
  });

  it("imports an edited fluid table as ordinary HTML with notices",()=>{
    const {owner,adapter,transfer}=staging(),html=value(exportEmailHtml(owner,transfer(wide)));
    const edits=[
      ["column share",'<col width="200" style="width:12.5%">','<col width="200" style="width:20%">'],
      ["column pixels",'<col width="200" style="width:12.5%">','<col width="250" style="width:12.5%">'],
      ["max width","max-width:1600px","max-width:1500px"],
      ["extra column attribute",'<col width="200" style="width:12.5%">','<col width="200" span="1" style="width:12.5%">'],
      ["colgroup attribute","<colgroup>",'<colgroup span="8">'],
    ] as const;
    for(const [label,before,after] of edits){
      const edited=html.replace(before,after);
      expect(edited,label).not.toBe(html);
      const imported=adapter.importHtml(edited);
      expect(imported.ok,label).toBe(true);
      expect(imported.losses.length,label).toBeGreaterThan(0);
      expect(imported.losses.map(notice=>notice.code),label).toContain("unsupported-style");
    }
  });
});
