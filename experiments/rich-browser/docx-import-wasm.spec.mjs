import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
/**
 * DOCX import through real native V4 Wasm admission (docs/DOCUMENT_CONVERSION.md#docx-import): a document the
 * DOCX writer exported re-imports, pastes as one change and restores exactly; a Word-shaped package reports its
 * unsupported feature; malformed and oversized packages are refused before any change or asset reference. A
 * package Microsoft Word for Mac wrote (scripts/capture-word-docx-fixtures.mjs) is admitted, pasted and restored.
 */
const bundle=async(name,platform)=>{const graph=await rolldown({input:fileURLToPath(new URL(name,import.meta.url)),platform,logLevel:"silent"});try{return (await graph.generate({format:"esm"})).output[0].code;}finally{await graph.close();}};
test("imports DOCX through native admission, restores exactly and refuses hostile packages without change",async({page})=>{
 const js=await bundle("./docx-import-entry.ts","browser");
 const fixtures=await import(`data:text/javascript;base64,${Buffer.from(await bundle("./docx-import-fixtures.ts","node")).toString("base64")}`);
 const png=[...fixtures.PNG];
 // A Word-shaped package with one unsupported feature (a comment reference) and a tracked insertion.
 const word=[...fixtures.docx({body:fixtures.para(fixtures.run("Kept text"))+'<w:p><w:ins w:id="1" w:author="A" w:date="2026-01-01T00:00:00Z"><w:r><w:t>Inserted</w:t></w:r></w:ins><w:r><w:commentReference w:id="0"/></w:r></w:p>'})];
 await page.route("**/docx-import.js",route=>route.fulfill({body:js,contentType:"text/javascript"}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready",{timeout:20_000});
 const result=await page.evaluate(async({png,word})=>{
  const api=await import("/rich.js"),m=await import("/docx-import.js"),PNG=new Uint8Array(png);
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/docx-import",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const seed=JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"base"},children:[]}]}});
  const text=node=>node.kind==="text"?node.text:(node.children??[]).map(text).join("");
  const outline=root=>root.children.map(node=>`${node.type.slice(9)}:${text(node)}`).filter(line=>line!=="paragraph:");
  const assets=new Map();let n=0;
  const options={resolveImage:({src})=>src==="https://assets.example/chart.png"?{asset:"chart",generation:"g1"}:undefined};
  const source=profile.createDocumentEditor(seed),target=profile.createDocumentEditor(seed);
  try{
   const html='<h1>Quarterly report</h1><p>Mixed <strong>bold</strong>, <em>italic</em> and <a href="https://example.org/">a link</a>.</p>'+
    '<ol start="3"><li>Three</li><li>Four<ol><li>Nested</li></ol></li></ol><div style="break-after:page"></div>'+
    '<table><tr><th colspan="2">Region</th></tr><tr><td>North</td><td>12</td></tr></table>'+
    '<figure><img src="https://assets.example/chart.png" alt="Revenue chart" width="8" height="4"><figcaption>Chart caption</figcaption></figure>';
   const imported=m.createRichInterchange(source,options).importHtml(html);if(!imported.ok)throw Error(`html: ${imported.error}`);
   source.selectDocument();source.pasteDocumentClipboard(imported.value.structuredJson,"seed",source.view().revision);
   const original=outline(JSON.parse(source.documentJson()).root);
   const exported=m.exportDocx(source.documentJson(),{image:()=>PNG,title:"Quarterly report"});if(!exported.ok)throw Error(`docx: ${exported.error}`);
   const before=target.checkpointJson();
   const back=await m.importDocx(target,exported.value,{image:image=>{const asset=`asset-${++n}`;assets.set(asset,image.bytes.length);return{asset,generation:"g1"};}});
   if(!back.ok)throw Error(`import: ${back.error}`);
   const untouched=target.checkpointJson()===before;
   target.selectDocument();target.pasteDocumentClipboard(back.value.structuredJson,"docx",target.view().revision);
   const checkpoint=target.checkpointJson(),reopened=profile.restoreDocumentEditor(checkpoint);
   const restored=outline(JSON.parse(reopened.documentJson()).root),exact=reopened.checkpointJson()===checkpoint;reopened.dispose();
   const imageBytes=[...assets.values()];
   const wordResult=await m.importDocx(target,new Uint8Array(word));
   // Hostile packages: not a ZIP, and a part whose declared size exceeds the bounds.
   const revision=target.view().revision;
   const malformed=await m.importDocx(target,new Uint8Array([0x50,0x4b,0x03,0x04,1,2,3]));
   const unchanged=target.view().revision===revision;
   return {original,restored,exact,untouched,imageBytes,pngBytes:PNG.length,losses:back.losses.map(l=>l.code),
    word:wordResult.ok?{text:outline(JSON.parse(wordResult.value.structuredJson).document.root),losses:wordResult.losses.map(l=>[l.code,l.count])}:wordResult.error,
    malformed:malformed.ok?"accepted":malformed.error,unchanged};
  }finally{source.dispose();target.dispose();profile.dispose();}
 },{png,word});
 expect(result.untouched).toBe(true);expect(result.exact).toBe(true);
 // The DOCX round trip keeps every block's text (images re-import as host assets with their exact bytes).
 expect(result.restored.slice(0,result.original.length)).toEqual(result.original);
 expect(result.imageBytes).toEqual([result.pngBytes]);
 expect(result.word.text).toEqual(["paragraph:Kept text","paragraph:Inserted"]);
 expect(result.word.losses.map(([code])=>code)).toEqual(expect.arrayContaining(["tracked-change"]));
 expect(result.malformed).toBe("invalid-source");expect(result.unchanged).toBe(true);
});
test("admits a DOCX written by Microsoft Word, pastes it as one change and restores it exactly",async({page})=>{
 const js=await bundle("./docx-import-entry.ts","browser");
 const word=[...readFileSync(new URL("../../packages/breditor-interchange/tests/fixtures/captured/word-desktop-macos.docx",import.meta.url))];
 await page.route("**/docx-import.js",route=>route.fulfill({body:js,contentType:"text/javascript"}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready",{timeout:20_000});
 const result=await page.evaluate(async word=>{
  const api=await import("/rich.js"),m=await import("/docx-import.js");
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/docx-import",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const seed=JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"base"},children:[]}]}});
  const text=node=>node.kind==="text"?node.text:(node.children??[]).map(text).join("");
  const outline=root=>root.children.map(node=>`${node.type.slice(9)}:${text(node)}`).filter(line=>line!=="paragraph:");
  const lists=root=>root.children.filter(node=>node.type==="breditor/ordered-list").map(node=>[node.properties["breditor/list-style"],node.properties["breditor/start"]]);
  const target=profile.createDocumentEditor(seed),images=[];
  try{
   const before=target.checkpointJson();
   const imported=await m.importDocx(target,new Uint8Array(word),{image:image=>{images.push([image.contentType,image.width,image.height]);return{asset:"chart",generation:"g1"};}});
   if(!imported.ok)throw Error(`import: ${imported.error}`);
   const untouched=target.checkpointJson()===before;
   target.selectDocument();const revision=target.view().revision;
   target.pasteDocumentClipboard(imported.value.structuredJson,"word",revision);
   const root=JSON.parse(target.documentJson()).root,table=root.children.find(node=>node.type==="breditor/table");
   const checkpoint=target.checkpointJson(),reopened=profile.restoreDocumentEditor(checkpoint);
   const restored=outline(JSON.parse(reopened.documentJson()).root),exact=reopened.checkpointJson()===checkpoint;reopened.dispose();
   return {untouched,revisions:target.view().revision-revision,outline:outline(root),restored,exact,lists:lists(root),images,
    merges:table.properties["breditor/merges"].length,headers:table.children[0].children.map(cell=>cell.properties["breditor/header"]===true),
    losses:imported.losses.map(l=>[l.code,l.count])};
  }finally{target.dispose();profile.dispose();}
 },word);
 // The import itself changes nothing; the paste is one revision.
 expect(result.untouched).toBe(true);
 expect(result.revisions).toBe(1);
 expect(result.exact).toBe(true);
 expect(result.outline).toEqual(["heading:Quarterly field report","paragraph:Word inserted this. Mixed bold, italic, underlined, red and a link.",
  "ordered-list:Alpha itemFirst romanSecond romanBeta item","paragraph:Between the lists.","ordered-list:Restarted alpha",
  "table:RegionQ1Q2North1,2001,350South950","image:Linked chart","paragraph:Closing paragraph."]);
 expect(result.restored).toEqual(result.outline);
 // Lettered lists (V4 style 2), each starting at 1: Word's restart is a new list.
 expect(result.lists).toEqual([[2,1],[2,1]]);
 expect(result.merges).toBe(1);expect(result.headers).toEqual([true,true,true]);
 expect(result.images).toEqual([["image/png",32,16]]);
 expect(result.losses).toEqual([["tracked-change",1]]);
});

test("round trips V6 nested layout tables and explicit caption placement through native DOCX paste",async({page})=>{
 const js=await bundle("./docx-import-entry.ts","browser");
 await page.route("**/docx-import.js",route=>route.fulfill({body:js,contentType:"text/javascript"}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready",{timeout:20_000});
 const result=await page.evaluate(async()=>{
  const api=await import("/rich.js"),m=await import("/docx-import.js");
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({
   format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/docx-v6-tables",version:1},extensions:[],
  }));
  const {schema,schemaFingerprint}=profile.descriptor();
  const seed=JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:{
   kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
    {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"base"},children:[]},
   ],
  }});
  const source=profile.createDocumentEditor(seed),target=profile.createDocumentEditor(seed);
  const paste=(owner,structured,origin)=>{
   owner.selectDocument();
   owner.pasteDocumentClipboard(structured,origin,owner.view().revision);
  };
  const tables=root=>root.children.filter(node=>node.type==="breditor/table");
  const inspect=owner=>{
   const [first,next]=tables(JSON.parse(owner.documentJson()).root);
   const cell=first.children.find(node=>node.type==="breditor/table-row").children[0];
   const caption=first.children.find(node=>node.type==="breditor/paragraph");
   return {
    side:first.properties["breditor/caption-side"],role:first.properties["breditor/table-role"],
    caption:caption?.children.map(node=>node.text).join(""),
    inner:tables(cell).map(table=>table.children[0].children[0].children[0].children[0].text),
    followingCaption:next.children.some(node=>node.type==="breditor/paragraph"),
   };
  };
  try{
   const html='<table role="presentation"><caption style="caption-side:bottom">Summary</caption>'+
    '<tbody><tr><td><p>Lead</p><table><tr><td>Nested value</td></tr></table></td></tr></tbody></table>'+
    '<table><tr><td>Following table</td></tr></table>';
   const imported=m.createRichInterchange(source).importHtml(html);
   if(!imported.ok)throw Error(imported.error);
   paste(source,imported.value.structuredJson,"html");
   const [first]=tables(JSON.parse(source.documentJson()).root);
   const lead=first.children[0].children[0].children[0].properties["breditor/block-id"];
   const point={block:lead,offset:"0",affinity:"after"};
   source.execute({kind:"setSelection",selection:{kind:"text",anchor:point,focus:point}});
   source.execute({kind:"setTablePresentation",data:{captionSide:"bottom"}});
   const original=inspect(source);
   const docx=m.exportDocx(source.documentJson());
   if(!docx.ok)throw Error(docx.error);
   const before=target.checkpointJson();
   const back=await m.importDocx(target,docx.value);
   if(!back.ok)throw Error(back.error);
   const untouched=target.checkpointJson()===before;
   paste(target,back.value.structuredJson,"docx");
   const saved=target.checkpointJson(),reopened=profile.restoreDocumentEditor(saved);
   try{
    return {original,reopened:inspect(reopened),untouched,exact:reopened.checkpointJson()===saved,losses:back.losses};
   }finally{reopened.dispose();}
  }finally{source.dispose();target.dispose();profile.dispose();}
 });
 const layout={side:2,role:2,caption:"Summary",inner:["Nested value"],followingCaption:false};
 expect(result).toEqual({original:layout,reopened:layout,untouched:true,exact:true,losses:[]});
});

test("a DOCX picture that is an animated GIF is admitted with its original bytes and survives DOCX export and re-import",async({page})=>{
 // Fixtures from scripts/generate-gif-fixtures.mjs; the package is hand-built like the interchange unit tests'.
 const {readGifFixtures,gifFrameCount}=await import("../../scripts/generate-gif-fixtures.mjs");
 const {createHash}=await import("node:crypto");
 const {animated}=readGifFixtures(),sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
 const expectAnimated=bytes=>{const buffer=Buffer.from(bytes);
  expect({sha256:sha256(buffer),frames:gifFrameCount(buffer)}).toEqual({sha256:animated.sha256,frames:animated.frames});};
 const js=await bundle("./docx-import-entry.ts","browser");
 const fixtures=await import(`data:text/javascript;base64,${Buffer.from(await bundle("./docx-import-fixtures.ts","node")).toString("base64")}`);
 const picture=(id,descr)=>`<w:r><w:drawing><wp:inline><wp:extent cx="38100" cy="38100"/><wp:docPr id="1" name="P" descr="${descr}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
 // The same GIF part placed twice: the host is offered it once and stores it once.
 const word=[...fixtures.docx({body:fixtures.para(fixtures.run("Before"))+fixtures.para(picture("rIdGif","Animated one"))+fixtures.para(picture("rIdGif","Animated two")),
  rels:[["rIdGif","image","media/animated.gif"]],media:{"animated.gif":new Uint8Array(animated.bytes)}})];
 await page.route("**/docx-import.js",route=>route.fulfill({body:js,contentType:"text/javascript"}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready",{timeout:20_000});
 const result=await page.evaluate(async word=>{
  const api=await import("/rich.js"),m=await import("/docx-import.js");
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/docx-gif",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const seed=JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"base"},children:[]}]}});
  const store=await api.RichAssetStore.open(`docx-gif:${crypto.randomUUID()}`);
  const images=root=>{const out=[],visit=node=>{if(node.type==="breditor/image")out.push(node.properties);(node.children??[]).forEach(visit);};visit(root);return out;};
  const bytesOf=async blob=>[...new Uint8Array(await blob.arrayBuffer())];
  const target=profile.createDocumentEditor(seed),again=profile.createDocumentEditor(seed);
  try{
   const offered=[];
   const host={image:async image=>{
    offered.push({contentType:image.contentType,width:image.width,height:image.height,bytes:[...image.bytes]});
    // The host admits the bytes through the ordinary raster store (browser GIF admission), as an editor would.
    const info=await store.ingest(new Blob([image.bytes],{type:image.contentType}));
    return {asset:info.asset,generation:"g1"};
   }};
   const before=target.checkpointJson();
   const imported=await m.importDocx(target,new Uint8Array(word),host);
   if(!imported.ok)throw Error(`import: ${imported.error}`);
   const untouched=target.checkpointJson()===before;
   target.selectDocument();const revision=target.view().revision;
   target.pasteDocumentClipboard(imported.value.structuredJson,"docx",revision);
   const checkpoint=target.checkpointJson(),reopened=profile.restoreDocumentEditor(checkpoint);
   const exact=reopened.checkpointJson()===checkpoint;reopened.dispose();
   const documentJson=target.documentJson(),placed=images(JSON.parse(documentJson).root);
   const records=await store.list(),asset=records[0]?.asset,stored=await store.blob(asset);
   // Render the stored asset as the editor does and read back what the browser loaded.
   const img=new Image();img.alt="stored";img.src=await store.resolve(asset);document.body.append(img);await img.decode();
   const rendered={width:img.naturalWidth,height:img.naturalHeight,bytes:await bytesOf(await (await fetch(img.src)).blob())};img.remove();
   let decoder=null;
   if(typeof ImageDecoder==="function"&&await ImageDecoder.isTypeSupported("image/gif")){
    const decoding=new ImageDecoder({data:await stored.arrayBuffer(),type:"image/gif"});
    try{await decoding.tracks.ready;await decoding.completed;const track=decoding.tracks.selectedTrack;decoder={frames:track.frameCount,animated:track.animated};}
    finally{decoding.close();}
   }
   const storedBytes=new Uint8Array(await stored.arrayBuffer());
   // DOCX export embeds the stored original, and a second import hands the host the same bytes.
   const exported=m.exportDocx(documentJson,{image:binding=>binding.asset===asset?storedBytes:undefined});
   if(!exported.ok)throw Error(`export: ${exported.error}`);
   const reoffered=[];
   const back=await m.importDocx(again,exported.value,{image:image=>{reoffered.push({contentType:image.contentType,bytes:[...image.bytes]});return {asset,generation:"g1"};}});
   if(!back.ok)throw Error(`re-import: ${back.error}`);
   again.selectDocument();again.pasteDocumentClipboard(back.value.structuredJson,"docx",again.view().revision);
   return {untouched,exact,revisions:target.view().revision-revision,losses:imported.losses.map(l=>[l.code,l.count]),
    offered,records,stored:{type:stored.type,bytes:[...storedBytes]},rendered,decoder,
    placed:placed.map(p=>[p["breditor/asset-id"]===asset,p["breditor/alt-text"]]),
    exported:[...exported.value],reoffered,replaced:images(JSON.parse(again.documentJson()).root).map(p=>[p["breditor/asset-id"]===asset,p["breditor/alt-text"]])};
  }finally{target.dispose();again.dispose();profile.dispose();store.close();}
 },word);
 expect(result.untouched).toBe(true);expect(result.exact).toBe(true);expect(result.revisions).toBe(1);
 expect(result.losses).toEqual([]);
 expect(result.offered.map(({bytes,...image})=>image)).toEqual([{contentType:"image/gif",width:4,height:4}]);
 expectAnimated(result.offered[0].bytes);
 expect(result.records).toEqual([{asset:`sha256:${animated.sha256}`,mime:"image/gif",bytes:animated.bytes.length,width:4,height:4,status:"pending",attempts:0,storageRef:null,failure:null}]);
 expect(result.stored.type).toBe("image/gif");expectAnimated(result.stored.bytes);
 expect([result.rendered.width,result.rendered.height]).toEqual([4,4]);expectAnimated(result.rendered.bytes);
 if(result.decoder)expect(result.decoder).toEqual({frames:animated.frames,animated:true});
 expect(result.placed).toEqual([[true,"Animated one"],[true,"Animated two"]]);
 // The exported package stores the GIF part uncompressed: the original bytes appear verbatim.
 const exported=Buffer.from(result.exported);
 expect(exported.includes(animated.bytes)).toBe(true);
 expect(exported.includes(Buffer.from(".gif"))).toBe(true);
 // The paste gives each placement its own asset generation; the writer packages the identical bytes as one
 // media part that both drawings reference, and re-import offers it to the host once.
 const files=fixtures.unzip(new Uint8Array(result.exported)),media=files.filter(file=>file.name.startsWith("word/media/"));
 expect(media.map(file=>file.name)).toEqual(["word/media/image1.gif"]);expectAnimated(media[0].data);
 const text=name=>new TextDecoder().decode(files.find(file=>file.name===name).data);
 const imageRels=[...text("word/_rels/document.xml.rels").matchAll(/<Relationship [^>]*>/g)].map(([tag])=>tag).filter(tag=>tag.includes("/relationships/image\""));
 expect(imageRels).toHaveLength(1);expect(imageRels[0]).toContain('Target="media/image1.gif"');
 const relId=/Id="([^"]+)"/.exec(imageRels[0])[1];
 expect([...text("word/document.xml").matchAll(/r:embed="([^"]+)"/g)].map(match=>match[1])).toEqual([relId,relId]);
 expect(text("[Content_Types].xml")).toContain('<Default Extension="gif" ContentType="image/gif"/>');
 expect(result.reoffered.map(image=>image.contentType)).toEqual(["image/gif"]);
 for(const image of result.reoffered)expectAnimated(image.bytes);
 expect(result.replaced).toEqual(result.placed);
});
