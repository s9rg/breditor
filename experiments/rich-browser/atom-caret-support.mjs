// Shared page setup for the atom-caret specs (not a spec itself): a real V4 Rust/Wasm document
// owner with document-v1 selection and typing-v1 history, mounted with the standard toolbar.
import {expect} from "@playwright/test";

/**
 * Build `[kinds...]` where each entry is "p:<id>:<text>", "r:<id>:<text>" (a paragraph with block
 * layout direction right to left) or "<atom>:<id>", and mount it. `options.rtl` makes the whole host
 * right to left; `options.width` narrows it so long paragraphs wrap; `options.editor` adds mount options.
 */
export async function mountAtoms(page,blocks,selection,options={}){
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async({blocks,selection,options})=>{
  const api=await import("/rich.js");
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/atom-caret",version:4},extensions:[]});
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const element=(type,id,children,extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const paragraph=(id,value)=>element("paragraph",id,text(value));
  const cell=(r,c)=>element("table-cell",`${r}${c}`,[paragraph(`${r}${c}-p`,`${r}${c}`)],{"breditor/column-id":c,"breditor/header":false});
  const make=spec=>{const [kind,id,value]=spec.split(":");switch(kind){
   case "p":return paragraph(id,value??"");
   case "r":return element("paragraph",id,text(value),{"breditor/block-direction":2});
   case "image":return element("image",id,[paragraph(`${id}-cap`,"Caption")],{"breditor/image-id":`${id}-img`,"breditor/asset-id":`${id}-asset`,"breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Chart"});
   case "rule":return element("horizontal-rule",id,[]);
   case "break":return element("page-break",id,[]);
   case "table":return element("table",id,[element("table-row",`${id}-r1`,[cell(`${id}-r1`,"a"),cell(`${id}-r1`,"b")],{"breditor/row-id":`${id}-r1`})],{"breditor/table-id":`${id}-t`,"breditor/columns":[{id:"a",width:120},{id:"b",width:120}],"breditor/merges":[],"breditor/retracted-merges":[]});
   default:throw Error(`Unknown block ${spec}`);
  }};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,bootstrap),binding=profile.descriptor();
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:blocks.map(make)};
  const core=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  core.enableTypingHistory();
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson());
  const host=document.createElement("main"),errors=[];document.body.append(host);
  if(options.rtl)host.dir="rtl";if(options.width)host.style.width=`${options.width}px`;
  const editor=api.mountDocumentRichEditor(host,{core,selectionEditing:"document-v1",inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),onError:error=>errors.push(String(error)),...(options.editor??{})});
  profile.dispose();
  if(selection)editor.execute({kind:"setSelection",selection},true);
  window.atoms={editor,core,errors};
 },{blocks,selection:selection??null,options});
}

/** The Rust selection, compact: "node:<id>", "gap:<before id or end>", "<block>:<offset>" for a caret, "document", or a range. */
export const at=page=>page.evaluate(()=>{const s=window.atoms.editor.view().selection;
 if(!s)return "none";if(s.kind==="node")return `node:${s.block}`;if(s.kind==="gap")return `gap:${s.before??"end"}`;if(s.kind==="document")return "document";
 if(s.kind==="grid")return `grid:${s.focus.table}`;
 return s.anchor.block===s.focus.block&&s.anchor.offset===s.focus.offset?`${s.focus.block}:${s.focus.offset}`:`${s.anchor.block}:${s.anchor.offset}-${s.focus.block}:${s.focus.offset}`;});

/** Root children as "kind" or "kind:text" (paragraphs), from the Rust document. */
export const blocks=page=>page.evaluate(()=>JSON.parse(window.atoms.editor.view().documentJson).root.children.map(n=>{
 const kind=n.type.slice(9);return kind==="paragraph"?`p:${n.children.map(c=>c.text??"\n").join("")}`:kind;}));

/** English status announcements for an atom selected by an arrow key. */
export const ANNOUNCEMENTS={image:"Image selected: Chart","horizontal-rule":"Horizontal rule selected","page-break":"Page break selected",table:"Table selected"};
export const errors=page=>page.evaluate(()=>window.atoms.errors);

export const caret=(block,offset=0)=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
export const node=block=>({kind:"node",block});

/** Focus the surface, publish `selection`, then press each key and return the selection after each. */
/** Wait until the native default, `selectionchange` and a deferred vertical check have all run. */
export const settle=page=>page.evaluate(()=>new Promise(resolve=>setTimeout(()=>requestAnimationFrame(()=>setTimeout(resolve,20)),0)));
/** Press each key with real keyboard input and return the settled Rust selection after each. */
export async function press(page,keys){
 const out=[];for(const key of keys){await page.keyboard.press(key);await settle(page);out.push(await at(page));}return out;
}
/** Rendered line count of a text block (distinct line boxes of its text). */
export const lineCount=(page,block)=>page.evaluate(block=>{const element=[...document.querySelectorAll("[data-rich-text]")].find(e=>e.dataset.richText===block),range=document.createRange();range.selectNodeContents(element);
 return new Set([...range.getClientRects()].filter(r=>r.width>0).map(r=>Math.round(r.top))).size;},block);
export async function focusAt(page,selection){
 await page.evaluate(selection=>{window.atoms.editor.focus();window.atoms.editor.execute({kind:"setSelection",selection},true);},selection);
}

/** Index of the caret's block among root children (or -1), to locate a freshly created paragraph. */
export const caretRootIndex=page=>page.evaluate(()=>{const s=window.atoms.editor.view().selection;if(s?.kind!=="text")return -1;
 return JSON.parse(window.atoms.editor.view().documentJson).root.children.findIndex(n=>n.properties["breditor/block-id"]===s.focus.block);});
export const caretOffset=async page=>{const value=await at(page);return value.includes(":")&&!value.startsWith("node:")?value.split(":").at(-1):null;};

/**
 * The shared keyboard contract for an atom with no editable interior reached from text
 * (image, horizontal rule, page break). `kind` is the support block kind; `type` the root kind name.
 */
export function atomCaretSuite(test,kind,type){
 const atom=id=>`${kind}:${id}`;
 test(`${type}: arrows from text select the atom, and leave it to the adjacent text edge`,async({page})=>{
  await mountAtoms(page,["p:a:Before",atom("x"),"p:b:After"]);
  await focusAt(page,caret("a",6));
  expect(await press(page,["ArrowRight"])).toEqual(["node:x"]);
  // The selected atom is announced in the editor's status region.
  expect(await page.evaluate(()=>window.atoms.editor.status.textContent)).toBe(ANNOUNCEMENTS[type]);
  expect(await press(page,["ArrowRight","ArrowLeft","ArrowLeft"])).toEqual(["b:0","node:x","a:6"]);
  await focusAt(page,caret("a",3));
  expect(await press(page,["ArrowDown","ArrowDown","ArrowUp","ArrowUp"])).toEqual(["node:x","b:0","node:x","a:6"]);
  // An interior caret keeps native horizontal movement.
  await focusAt(page,caret("a",3));
  // (native movement reaches Rust through the asynchronous selectionchange event)
  await page.keyboard.press("ArrowRight");
  await expect.poll(()=>at(page)).toBe("a:4");
  expect(await blocks(page)).toEqual(["p:Before",type,"p:After"]);
  expect(await errors(page)).toEqual([]);
 });
 test(`${type}: first and last block keep the atom at the boundary; Shift+Enter/Enter add text`,async({page})=>{
  await mountAtoms(page,[atom("x"),"p:b:After"]);
  await focusAt(page,caret("b",0));
  expect(await press(page,["ArrowUp","ArrowUp","ArrowLeft"])).toEqual(["node:x","node:x","node:x"]);
  await page.keyboard.press("Shift+Enter");
  expect(await blocks(page)).toEqual(["p:",type,"p:After"]);
  expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([0,"0"]);
  await page.keyboard.type("Hi");
  expect(await blocks(page)).toEqual(["p:Hi",type,"p:After"]);
  expect(await press(page,["ArrowRight"])).toEqual(["node:x"]);
  await mountAtoms(page,["p:a:Before",atom("x")]);
  await focusAt(page,caret("a",6));
  expect(await press(page,["ArrowDown","ArrowDown","ArrowRight"])).toEqual(["node:x","node:x","node:x"]);
  await page.keyboard.press("Enter");
  expect(await blocks(page)).toEqual(["p:Before",type,"p:"]);
  expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([2,"0"]);
  await page.keyboard.type("Z");
  expect(await blocks(page)).toEqual(["p:Before",type,"p:Z"]);
  expect(await press(page,["ArrowUp","ArrowUp"])).toEqual(["node:x","a:6"]);
  expect(await errors(page)).toEqual([]);
 });
 test(`${type}: the only block stays selected on every arrow and Enter/Undo/Redo keep a caret`,async({page})=>{
  await mountAtoms(page,[atom("x")]);
  await focusAt(page,node("x"));
  expect(await press(page,["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"])).toEqual(["node:x","node:x","node:x","node:x"]);
  await page.keyboard.press("Enter");
  expect(await blocks(page)).toEqual([type,"p:"]);
  expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([1,"0"]);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await blocks(page)).toEqual([type]);
  expect(await at(page)).toBe("node:x");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  expect(await blocks(page)).toEqual([type,"p:"]);
  expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([1,"0"]);
  expect(await errors(page)).toEqual([]);
 });
 test(`${type}: two adjacent atoms are separate stops and Enter creates text between them`,async({page})=>{
  await mountAtoms(page,["p:a:Before",atom("x"),atom("y"),"p:b:After"]);
  await focusAt(page,caret("a",6));
  expect(await press(page,["ArrowDown","ArrowDown","ArrowDown","ArrowUp","ArrowUp","ArrowLeft"])).toEqual(["node:x","node:y","b:0","node:y","node:x","a:6"]);
  await focusAt(page,node("x"));
  expect(await press(page,["ArrowRight"])).toEqual(["node:y"]);
  await page.keyboard.press("Shift+Enter");
  expect(await blocks(page)).toEqual(["p:Before",type,"p:",type,"p:After"]);
  expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([2,"0"]);
  const between=await at(page);
  expect(await press(page,["ArrowRight","ArrowLeft","ArrowLeft","ArrowRight"])).toEqual(["node:y",between,"node:x",between]);
  expect(await errors(page)).toEqual([]);
 });
 test(`${type}: Shift+Enter beside the atom is a soft break in the text block`,async({page})=>{
  await mountAtoms(page,["p:a:Before",atom("x"),"p:b:After"]);
  await focusAt(page,caret("a",6));
  await page.keyboard.press("Shift+Enter");
  expect(await blocks(page)).toEqual(["p:Before\n",type,"p:After"]);
  expect(await at(page)).toBe("a:7");
  expect(await press(page,["ArrowRight"])).toEqual(["node:x"]);
  await focusAt(page,caret("b",0));
  await page.keyboard.press("Shift+Enter");
  expect(await blocks(page)).toEqual(["p:Before\n",type,"p:\nAfter"]);
  expect(await at(page)).toBe("b:1");
  expect(await press(page,["ArrowLeft","ArrowLeft"])).toEqual(["b:0","node:x"]);
  expect(await errors(page)).toEqual([]);
 });
 test(`${type}: typing on the selected atom replaces it with text in one Undo step`,async({page})=>{
  await mountAtoms(page,["p:a:Before",atom("x"),"p:b:After"]);
  await focusAt(page,caret("a",6));
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("Qz");
  expect(await blocks(page)).toEqual(["p:Before","p:Qz","p:After"]);
  expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([1,"2"]);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await blocks(page)).toEqual(["p:Before",type,"p:After"]);
  expect(await at(page)).toBe("node:x");
  expect(await errors(page)).toEqual([]);
 });
 test(`${type}: deleting the last atom and Select All + Delete always leave a caret, through Undo/Redo`,async({page})=>{
  for(const key of ["Delete","Backspace"]){
   await mountAtoms(page,[atom("x")]);
   await focusAt(page,node("x"));
   await page.keyboard.press(key);
   expect(await blocks(page)).toEqual(["p:"]);
   expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([0,"0"]);
   await page.keyboard.press("ControlOrMeta+z");
   expect(await blocks(page)).toEqual([type]);
   expect(await at(page)).toBe("node:x");
   await page.keyboard.press("ControlOrMeta+Shift+z");
   expect(await blocks(page)).toEqual(["p:"]);
   expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([0,"0"]);
   await page.keyboard.type("ok");
   expect(await blocks(page)).toEqual(["p:ok"]);
  }
  await mountAtoms(page,[atom("x"),"p:b:After",atom("y")]);
  await focusAt(page,caret("b",2));
  await page.keyboard.press("ControlOrMeta+a");
  expect(await at(page)).toBe("document");
  await page.keyboard.press("Delete");
  expect(await blocks(page)).toEqual(["p:"]);
  expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([0,"0"]);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await blocks(page)).toEqual([type,"p:After",type]);
  expect(await at(page)).toBe("document");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  expect(await blocks(page)).toEqual(["p:"]);
  await page.keyboard.type("A");
  expect(await blocks(page)).toEqual(["p:A"]);
  expect(await errors(page)).toEqual([]);
 });
}

// Line start/end keys: macOS uses Cmd+Left/Right (Home/End scroll the page there).
const LINE_END=process.platform==="darwin"?"Meta+ArrowRight":"End",LINE_START=process.platform==="darwin"?"Meta+ArrowLeft":"Home";
const LONG="alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo";
/**
 * Right-to-left blocks and wrapped lines next to an atom. `targets` are the selections reached from
 * the text before (`after`) and after (`before`) the atom: the atom itself, or a table's edge cells.
 */
export function directionAndWrapSuite(test,kind,type,targets){
 const atom=id=>`${kind}:${id}`;
 test(`${type}: in right-to-left text ArrowLeft moves forward and ArrowRight backward`,async({page})=>{
  await mountAtoms(page,["r:a:שלום",atom("x"),"r:b:עולם"],undefined,{rtl:true});
  await focusAt(page,caret("a",4));
  expect(await press(page,["ArrowLeft"])).toEqual([targets.after]);
  await focusAt(page,caret("b",0));
  expect(await press(page,["ArrowRight"])).toEqual([targets.before]);
  // Opposite edges stay native: offset 0 + ArrowLeft and the end + ArrowRight move inside the text.
  await focusAt(page,caret("b",0));
  expect(await press(page,["ArrowLeft"])).toEqual(["b:1"]);
  await focusAt(page,caret("a",4));
  expect(await press(page,["ArrowRight"])).toEqual(["a:3"]);
  if(targets.after.startsWith("node:")){
   // A selected atom in a right-to-left document leaves with the same mirrored keys.
   await focusAt(page,node("x"));
   expect(await press(page,["ArrowLeft","ArrowRight","ArrowRight"])).toEqual(["b:0","node:x","a:4"]);
  }else{
   await focusAt(page,caret("x-r1a-p",0));
   expect(await press(page,["ArrowRight"])).toEqual(["a:4"]);
   await focusAt(page,caret("x-r1b-p",5));
   expect(await press(page,["ArrowLeft"])).toEqual(["b:0"]);
  }
  expect(await errors(page)).toEqual([]);
 });
 test(`${type}: Up/Down visit every wrapped line before reaching the atom`,async({page})=>{
  await mountAtoms(page,[`p:a:${LONG}`,atom("x"),`p:b:${LONG}`],undefined,{width:220});
  const lines=await lineCount(page,"a");
  expect(lines).toBeGreaterThanOrEqual(3);
  // Down from the first line stays in the block for every following line, then reaches the target.
  await focusAt(page,caret("a",0));
  const down=await press(page,Array(lines-1).fill("ArrowDown"));
  expect(down.every(value=>value.startsWith("a:"))).toBe(true);
  expect(new Set(down).size).toBe(lines-1);
  // A table is entered in the column under the caret, read just before the key that leaves the block.
  const expectAfter=async()=>targets.column?`${await cellUnderCaret(page,targets.column)}:0`:targets.after;
  let expected=await expectAfter(),next=(await press(page,["ArrowDown"]))[0];
  // Some engines first move to the end of the last line; that is still the same block.
  if(next.startsWith("a:")){expected=await expectAfter();next=(await press(page,["ArrowDown"]))[0];}
  expect(next).toBe(expected);
  // Up from the last line of the following block, symmetrically.
  await focusAt(page,caret("b",LONG.length));
  const up=await press(page,Array(lines-1).fill("ArrowUp"));
  expect(up.every(value=>value.startsWith("b:"))).toBe(true);
  const expectBefore=async()=>targets.column?`${await cellUnderCaret(page,targets.column,true)}`:targets.before;
  expected=await expectBefore();next=(await press(page,["ArrowUp"]))[0];
  if(next.startsWith("b:")){expected=await expectBefore();next=(await press(page,["ArrowUp"]))[0];}
  expect(next).toBe(expected);
  expect(await errors(page)).toEqual([]);
 });
 test(`${type}: a caret at a soft-wrap point moves to the adjacent line, not past it`,async({page})=>{
  await mountAtoms(page,[`p:a:${LONG}`,atom("x"),`p:b:${LONG}`],undefined,{width:220});
  // End of the first line of the block before the atom (the wrap point), then Down: line two.
  await focusAt(page,caret("a",0));
  expect((await press(page,[LINE_END]))[0]).toMatch(/^a:[1-9]/);
  expect((await press(page,["ArrowDown"]))[0]).toMatch(/^a:/);
  // Start of the second line of the block after the atom (the wrap point), then Up: line one.
  await focusAt(page,caret("b",0));
  const second=(await press(page,["ArrowDown",LINE_START]))[1];
  expect(second).toMatch(/^b:[1-9]/);
  expect((await press(page,["ArrowUp"]))[0]).toBe("b:0");
  expect(await errors(page)).toEqual([]);
 });
}

/** The text block id of the `table` cell under the current caret's x (nearest column), `:<end>` when `end`. */
async function cellUnderCaret(page,table,end=false){
 return page.evaluate(({table,end})=>{
  const s=getSelection(),r=s.getRangeAt(0).cloneRange();r.collapse(false);const rect=r.getClientRects()[0]??r.getBoundingClientRect();
  const holder=s.focusNode?.nodeType===1?s.focusNode:s.focusNode?.parentElement,x=rect&&(rect.width||rect.height)?rect.left:holder.closest("[data-rich-text]").getBoundingClientRect().left;
  const cells=[...document.querySelectorAll(`table[data-rich-block="${table}"] td,table[data-rich-block="${table}"] th`)];
  let best,distance=Infinity;
  for(const cell of cells){const b=cell.getBoundingClientRect(),d=x<b.left?b.left-x:x>b.right?x-b.right:0;if(d<distance){best=cell;distance=d;}}
  const texts=[...best.querySelectorAll("[data-rich-text]")],target=end?texts.at(-1):texts[0];
  return end?`${target.dataset.richText}:${target.textContent.length}`:target.dataset.richText;
 },{table,end});
}
