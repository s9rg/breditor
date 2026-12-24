import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
import {makeTestPng} from "../../scripts/test-raster.mjs";
import {corpusDocuments} from "../../scripts/email-client-corpus.mjs";

async function loadEmailModules(page){
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 const js=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
 await page.route("**/email-interchange.js",route=>route.fulfill({body:js,contentType:"text/javascript"}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{window.emailModules=await Promise.all([import("/rich.js"),import("/email-interchange.js")]);});
}

test("exports inline-style email HTML from a native V4 owner and re-imports the same semantics",async({page})=>{
 await loadEmailModules(page);
 const requests=[];
 page.on("request",request=>requests.push(request.url()));
 const result=await page.evaluate(async()=>{
  const [api,{createRichInterchange,exportEmailHtml,importHtmlPage}]=window.emailModules;
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/email-export",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"original"},children:[]}]};
  const owner=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}));
  try{
   const adapter=createRichInterchange(owner);
   const source='<h1 style="text-align:center">Monthly <em>news</em></h1>'+
    '<p style="text-align:start">Plain <strong>bold</strong> <span style="color:#cc0000">red</span> <span style="font-size:20px">large</span> '+
    '<span style="font-family:serif">serif</span> <code>inline()</code> <a href="https://example.test/a">link</a></p>'+
    '<blockquote><p>Quoted</p></blockquote><pre><code class="language-ts">const x = 1;</code></pre><hr>'+
    '<ol type="a" start="3"><li><p>Lettered</p></li></ol><ul><li><input type="checkbox" disabled checked><p>Done</p></li></ul>'+
    '<table><colgroup><col width="120"><col width="200"></colgroup><tbody><tr><th><p>Name</p></th><th><p>Value</p></th></tr>'+
    '<tr><td colspan="2"><div data-breditor-cell-partition="1" data-breditor-cell-row="0" data-breditor-cell-column="0" data-breditor-cell-header="0"><p>Merged</p></div>'+
    '<div data-breditor-cell-partition="1" data-breditor-cell-row="0" data-breditor-cell-column="1" data-breditor-cell-header="0"><p></p></div></td></tr></tbody></table>';
   const admitted=adapter.importHtml(source,{kind:"flow"});
   if(!admitted.ok)throw Error(admitted.error);
   const transfer=admitted.value.structuredJson;
   const preset={width:600,background:"#eef2f7",preheader:"Preview text"};
   const email=exportEmailHtml(owner,transfer,{page:{title:"Newsletter",language:"en"},preset});
   if(!email.ok)throw Error(email.error);
   // Render with scripts disabled and no stylesheet: every presentation must come from inline styles.
   const frame=document.createElement("iframe");frame.setAttribute("sandbox","allow-same-origin");frame.style.width="800px";frame.style.height="1200px";
   const loaded=new Promise(resolve=>frame.addEventListener("load",resolve,{once:true}));frame.srcdoc=email.value;document.body.append(frame);await loaded;
   const doc=frame.contentDocument,style=(selector,property)=>frame.contentWindow.getComputedStyle(doc.querySelector(selector)).getPropertyValue(property);
   const rendered={stylesheets:doc.styleSheets.length,classStyled:doc.querySelectorAll("[class]:not(code):not(.breditor-mention)").length,
    scripts:doc.querySelectorAll("script,[onload],[onclick]").length,title:doc.title,
    column:doc.querySelector('table[role="presentation"] table').getBoundingClientRect().width,
    h1:style("h1","text-align"),red:style('span[style*="#cc0000"]',"color"),code:style("p code","font-family").includes("monospace"),
    quote:style("blockquote","border-left-style"),cell:style('table[border="1"] td',"border-top-style"),th:style("th","font-weight"),
    marker:style("ol","list-style-type"),preheader:style('[data-breditor-email="preheader"]',"display")};
   frame.remove();
   // Fragment import inherits a root `lang` into the body as for any page, so it reads the fragment form.
   const fragmentEmail=exportEmailHtml(owner,transfer);if(!fragmentEmail.ok)throw Error(fragmentEmail.error);
   const page=importHtmlPage(owner,email.value),fragment=adapter.importHtml(fragmentEmail.value);
   if(!page.ok||!fragment.ok)throw Error("Expected the email to re-import");
   const canonical=json=>{const value=adapter.exportHtml(json);if(!value.ok)throw Error(value.error);return value.value;};
   return {rendered,losses:[page.losses.length,fragment.losses.length],metadata:page.value.metadata,preset:page.value.email,
    same:[canonical(page.value.body.structuredJson)===canonical(transfer),canonical(fragment.value.structuredJson)===canonical(transfer)],
    stable:(()=>{const again=exportEmailHtml(owner,page.value.body.structuredJson,{page:page.value.metadata,preset:page.value.email});return again.ok&&again.value===email.value;})()};
  }finally{owner.dispose();profile.dispose();}
 });
 expect(result).toEqual({
  rendered:{stylesheets:0,classStyled:0,scripts:0,title:"Newsletter",column:600,h1:"center",red:"rgb(204, 0, 0)",code:true,quote:"solid",cell:"solid",th:"700",marker:"lower-alpha",preheader:"none"},
  losses:[0,0],metadata:{title:"Newsletter",language:"en"},preset:{width:600,background:"#eef2f7",contentBackground:"#ffffff",preheader:"Preview text"},same:[true,true],stable:true,
 });
 expect(requests).toEqual([]);
});

test("re-imports an edited preset layout as native V6 presentation tables",async({page})=>{
 await loadEmailModules(page);
 const result=await page.evaluate(()=>{
  const [api,{createRichInterchange,exportEmailHtml,importHtmlPage}]=window.emailModules;
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/email-layout",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"original"},children:[]}]};
  const owner=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}));
  const value=result=>{if(!result.ok)throw Error(result.error);return result.value;};
  try{
   const adapter=createRichInterchange(owner),source=value(adapter.importHtml("<p>Newsletter body</p>",{kind:"flow"}));
   const original=value(exportEmailHtml(owner,source.structuredJson,{page:{title:"Newsletter"},preset:{}}));
   const changed=original.replace('style="padding:24px;text-align:left"','style="padding:24px;text-align:center"');
   const imported=importHtmlPage(owner,changed),{metadata,body,email}=value(imported);
   const output=value(adapter.exportHtml(body.structuredJson));
   return {edited:changed!==original,metadata,preset:email??null,losses:imported.losses.map(notice=>notice.code),
    layouts:(output.match(/role="presentation"/gu)??[]).length,
    alignment:output.includes("text-align:center"),text:output.includes("Newsletter body")};
  }finally{owner.dispose();profile.dispose();}
 });
 expect(result).toMatchObject({edited:true,metadata:{title:"Newsletter"},preset:null,losses:expect.arrayContaining(["unsupported-attribute"]),layouts:2,alignment:true,text:true});
});

test("a preset column shrinks to a 375 px phone and own-direction blocks align to their own start",async({page})=>{
 await loadEmailModules(page);
 const png=Buffer.from(makeTestPng(560,200,"email phone width"));
 await page.route("https://images.example.test/**",route=>route.fulfill({body:png,contentType:"image/png"}));
 const result=await page.evaluate(async()=>{
  const [api,{createRichInterchange,exportEmailHtml}]=window.emailModules;
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/email-phone",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"original"},children:[]}]};
  const owner=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}));
  const value=result=>{if(!result.ok)throw Error(result.error);return result.value;};
  const asset="sha256:"+"a".repeat(64),src="https://images.example.test/hero.png";
  const options={resolveImage:image=>image.src===src?{asset,generation:"1"}:undefined,exportImage:image=>image.asset===asset?src:undefined};
  try{
   const adapter=createRichInterchange(owner,options);
   const source=value(adapter.importHtml('<p>Inherited right-to-left paragraph.</p><p dir="ltr">An embedded left-to-right paragraph.</p>'+
    '<p dir="ltr" style="text-align:end">Explicit end.</p><p dir="rtl">Own right-to-left.</p>'+
    `<figure><img src="${src}" alt="Banner" width="560" height="200"></figure>`,{kind:"flow"}));
   const html=value(exportEmailHtml(owner,source.structuredJson,{exportImage:options.exportImage,page:{title:"Phone",language:"he",direction:"rtl"},preset:{width:600}}));
   const render=async width=>{
    const frame=document.createElement("iframe");frame.setAttribute("sandbox","allow-same-origin");frame.style.width=`${width}px`;frame.style.height="900px";frame.style.border="0";
    const loaded=new Promise(resolve=>frame.addEventListener("load",resolve,{once:true}));frame.srcdoc=html;document.body.append(frame);await loaded;
    const doc=frame.contentDocument,image=doc.querySelector("img");
    if(!image.complete)await new Promise(resolve=>image.addEventListener("load",resolve,{once:true}));
    const column=doc.querySelector('table[role="presentation"] table').getBoundingClientRect(),picture=image.getBoundingClientRect();
    const align=[...doc.querySelectorAll("p")].map(p=>frame.contentWindow.getComputedStyle(p).textAlign);
    const out={scroll:doc.documentElement.scrollWidth<=width,column:Math.round(column.width),
     imageInside:picture.left>=column.left-0.5&&picture.right<=column.right+0.5,imageWidth:Math.round(picture.width),align};
    frame.remove();return out;
   };
   return {phone:await render(375),desktop:await render(800)};
  }finally{owner.dispose();profile.dispose();}
 });
 // A 375 px viewport: wrapper padding 12 px per side leaves a 351 px column, and the 560 px image scales into its 303 px content box.
 const align=["right","left","end","right"];
 expect(result).toEqual({phone:{scroll:true,column:351,imageInside:true,imageWidth:303,align},desktop:{scroll:true,column:600,imageInside:true,imageWidth:552,align}});
});

test("a table wider than the column shrinks with it at 375 and 800 px without page-level horizontal scroll",async({page})=>{
 await loadEmailModules(page);
 const result=await page.evaluate(async()=>{
  const [api,{createRichInterchange,exportEmailHtml,importHtmlPage}]=window.emailModules;
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/email-wide-table",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"original"},children:[]}]};
  const owner=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}));
  const value=result=>{if(!result.ok)throw Error(result.error);return result.value;};
  try{
   const adapter=createRichInterchange(owner);
   // Eight 200 px columns: a header row, a long unbroken word and URL, a merged cell and a nested table.
   const part=(r,c,text)=>`<div data-breditor-cell-partition="1" data-breditor-cell-row="${r}" data-breditor-cell-column="${c}" data-breditor-cell-header="0"><p>${text}</p></div>`;
   const cells=(from,text)=>Array.from({length:8-from},(_,i)=>`<td><p>${text(i+from)}</p></td>`).join("");
   const source=value(adapter.importHtml(`<table><colgroup>${'<col width="200">'.repeat(8)}</colgroup><tbody>`+
    `<tr>${Array.from({length:8},(_,c)=>`<th><p>Heading ${c+1}</p></th>`).join("")}</tr>`+
    `<tr><td><p>Supercalifragilisticexpialidocious</p></td><td><p>https://www.example.com/a/long/path/without/spaces</p></td>${cells(2,c=>`Cell ${c+1}`)}</tr>`+
    `<tr><td colspan="2">${part(0,0,"Merged across two columns")}${part(0,1,"")}</td>`+
    `<td><table><colgroup><col width="150"><col width="150"></colgroup><tbody><tr><td><p>Inner A</p></td><td><p>Inner B</p></td></tr></tbody></table></td>${cells(3,c=>`Cell ${c+1}`)}</tr>`+
    `</tbody></table><p>Text after the table.</p>`,{kind:"flow"}));
   const html=value(exportEmailHtml(owner,source.structuredJson,{page:{title:"Wide"},preset:{width:600}}));
   const render=async width=>{
    const frame=document.createElement("iframe");frame.setAttribute("sandbox","allow-same-origin");frame.style.width=`${width}px`;frame.style.height="900px";frame.style.border="0";
    const loaded=new Promise(resolve=>frame.addEventListener("load",resolve,{once:true}));frame.srcdoc=html;document.body.append(frame);await loaded;
    const doc=frame.contentDocument,column=doc.querySelector('table[role="presentation"] table').getBoundingClientRect();
    const [outer,inner]=[...doc.querySelectorAll('[data-breditor-email="content"] table')].map(table=>table.getBoundingClientRect());
    const out={scroll:doc.documentElement.scrollWidth<=width,column:Math.round(column.width),table:Math.round(outer.width),
     inside:outer.left>=column.left-0.5&&outer.right<=column.right+0.5&&inner.left>=outer.left-0.5&&inner.right<=outer.right+0.5};
    frame.remove();return out;
   };
   const imported=importHtmlPage(owner,html),canonical=json=>value(adapter.exportHtml(json));
   return {phone:await render(375),desktop:await render(800),fluid:(html.match(/table-layout:fixed/gu)??[]).length,
    losses:imported.losses.map(notice=>notice.code),same:canonical(value(imported).body.structuredJson)===canonical(source.structuredJson),
    stable:value(exportEmailHtml(owner,value(imported).body.structuredJson,{page:{title:"Wide"},preset:value(imported).email}))===html};
  }finally{owner.dispose();profile.dispose();}
 });
 // The 1600 px table fills the 303 px phone content box (375 less 2 x 12 px page margin and 2 x 24 px padding) and the 552 px desktop one.
 expect(result).toEqual({phone:{scroll:true,column:351,table:303,inside:true},desktop:{scroll:true,column:600,table:552,inside:true},fluid:2,losses:[],same:true,stable:true});
});

test("the eight-column corpus table stays legible at 360 to 400 px and unchanged on desktop",async({page})=>{
 await loadEmailModules(page);
 const corpus=corpusDocuments.find(document=>document.id==="10-wide-table");
 const result=await page.evaluate(async corpus=>{
  const [api,{createRichInterchange,exportEmailHtml,importHtmlPage}]=window.emailModules;
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/email-phone-table",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"original"},children:[]}]};
  const owner=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}));
  const value=result=>{if(!result.ok)throw Error(result.error);return result.value;};
  try{
   const adapter=createRichInterchange(owner),source=value(adapter.importHtml(corpus.html,{kind:"flow"}));
   const pageMetadata={title:corpus.title,language:corpus.language,direction:corpus.direction};
   const html=value(exportEmailHtml(owner,source.structuredJson,{page:pageMetadata,preset:corpus.preset}));
   const render=async width=>{
    const frame=document.createElement("iframe");frame.setAttribute("sandbox","allow-same-origin");frame.style.width=`${width}px`;frame.style.height="1200px";frame.style.border="0";
    const loaded=new Promise(resolve=>frame.addEventListener("load",resolve,{once:true}));frame.srcdoc=html;document.body.append(frame);await loaded;
    const doc=frame.contentDocument,view=frame.contentWindow,outer=doc.querySelector('[data-breditor-email="content"] > table');
    const cells=[...doc.querySelectorAll('[data-breditor-email="content"] table :is(td,th)')],box=outer.getBoundingClientRect();
    // Lines of a cell's own paragraph: its height over its line height.
    const lines=cell=>{const p=cell.querySelector(":scope > p");const style=view.getComputedStyle(p);return Math.round(p.getBoundingClientRect().height/parseFloat(style.lineHeight));};
    const short=cells.filter(cell=>/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun|Off|\d-\d\d)$/u.test(cell.textContent.trim()));
    const first=view.getComputedStyle(cells[0]);
    const out={scroll:doc.documentElement.scrollWidth<=width,table:Math.round(box.width),
     // No cell's content is wider than the cell (nothing clipped or spilling into the next column), and every cell is inside the table.
     overflowing:cells.filter(cell=>cell.scrollWidth>cell.clientWidth+1).length,
     outside:cells.filter(cell=>{const r=cell.getBoundingClientRect();return r.left<box.left-0.5||r.right>box.right+0.5;}).length,
     shortCells:short.length,brokenShort:short.filter(cell=>lines(cell)!==1).map(cell=>cell.textContent.trim()),
     font:parseFloat(first.fontSize),padding:[parseFloat(first.paddingTop),parseFloat(first.paddingLeft)]};
    frame.remove();return out;
   };
   const imported=importHtmlPage(owner,html);
   const widths={};for(const width of [360,375,400,800])widths[width]=await render(width);
   return {widths,losses:imported.losses.map(notice=>notice.code),
    stable:value(exportEmailHtml(owner,value(imported).body.structuredJson,{page:value(imported).metadata,preset:value(imported).email}))===html};
  }finally{owner.dispose();profile.dispose();}
 },corpus);
 // 8 three-letter day and hour cells per body row plus seven day headers: 17 short cells, none broken across lines.
 for(const width of [360,375,400]){
  const at=result.widths[width];
  expect(at,`${width}`).toMatchObject({scroll:true,table:width-72,overflowing:0,outside:0,shortCells:17,brokenShort:[]});
  // Text and padding shrink with the viewport but text stays at least 12 px.
  expect(at.font,`${width}`).toBeGreaterThanOrEqual(12);
  expect(at.font,`${width}`).toBeLessThan(16);
  expect(at.padding[1],`${width}`).toBeLessThan(8);
 }
 // Desktop: the same 16 px text and 6 px / 8 px cell padding as an ordinary table.
 expect(result.widths[800]).toEqual({scroll:true,table:552,overflowing:0,outside:0,shortCells:17,brokenShort:[],font:16,padding:[6,8]});
 expect(result).toMatchObject({losses:[],stable:true});
});

test("layout tables keep border=\"0\", data tables border=\"1\", and both re-import through native admission without notices",async({page})=>{
 await loadEmailModules(page);
 const result=await page.evaluate(()=>{
  const [api,{createRichInterchange,exportEmailHtml,importHtmlPage}]=window.emailModules;
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/email-borders",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"original"},children:[]}]};
  const owner=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}));
  const value=result=>{if(!result.ok)throw Error(result.error);return result.value;};
  const roles=json=>{const found=[];const walk=node=>{if(node.type==="breditor/table")found.push(node.properties["breditor/table-role"]??1);(node.children??[]).forEach(walk);};walk(JSON.parse(json).document.root);return found;};
  try{
   const adapter=createRichInterchange(owner);
   const table=(attributes,text,widths=[120,200])=>`<table${attributes}><colgroup>${widths.map(w=>`<col width="${w}">`).join("")}</colgroup><tbody><tr>${widths.map((_,c)=>`<td><p>${text} ${c}</p></td>`).join("")}</tr></tbody></table>`;
   const source=value(adapter.importHtml(table(' role="presentation"',"Layout")+table("","Data")+table(' role="presentation"',"Wide layout",[400,400]),{kind:"flow"})).structuredJson;
   const html=value(exportEmailHtml(owner,source,{page:{title:"Borders"},preset:{}})),fragment=value(exportEmailHtml(owner,source));
   const page=importHtmlPage(owner,html),again=adapter.importHtml(fragment),canonical=json=>value(adapter.exportHtml(json));
   // A received message: the same tables with no border attribute, and with border="0".
   const received=["",' border="0"'].map(border=>adapter.importHtml(table(border,"Received")+table(`${border} role="presentation"`,"Received layout")));
   return {legacy:[...html.matchAll(/<table( role="presentation")? border="(\d)" cellpadding="6" cellspacing="0"/gu)].map(m=>`${m[1]?"layout":"data"}:${m[2]}`),
    losses:[page.losses.map(n=>n.code),again.losses.map(n=>n.code),...received.map(r=>r.losses.map(n=>n.code))],
    roles:[roles(source),roles(value(page).body.structuredJson),roles(value(again).structuredJson),...received.map(r=>roles(value(r).structuredJson))],
    same:[canonical(value(page).body.structuredJson)===canonical(source),canonical(value(again).structuredJson)===canonical(source)],
    stable:value(exportEmailHtml(owner,value(page).body.structuredJson,{page:value(page).metadata,preset:value(page).email}))===html};
  }finally{owner.dispose();profile.dispose();}
 });
 expect(result).toEqual({legacy:["layout:0","data:1","layout:0"],losses:[[],[],[],[]],roles:[[2,1,2],[2,1,2],[2,1,2],[1,2],[1,2]],same:[true,true],stable:true});
});
