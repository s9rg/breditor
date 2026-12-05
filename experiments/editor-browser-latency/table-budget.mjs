import {expect} from "@playwright/test";
import {tablePropertyBoundary} from "./workloads.mjs";

export async function verifyExactTableBudget(page,seed){
 const {target,extraBlock,atLimit,atLimitValues,oneOver,oneOverValues}=tablePropertyBoundary(seed);
 const {block,text,path,dimensions}=target;
 expect([atLimitValues,oneOverValues]).toEqual([10_000,10_001]);

 const live=await page.evaluateHandle(async documentJson=>{
  const {sdk}=window;
  const host=document.createElement("div"),errors=[];
  host.id="table-property-boundary";
  document.body.append(host);
  try{
   const editor=await sdk.openLocalEditor({host,history:"typing-v1",
    initial:{kind:"document",documentJson},onError:error=>errors.push(String(error))});
   return {editor,host,errors};
  }catch(error){
   host.remove();
   throw error;
  }
 },atLimit);

 try{
  const host=page.locator("#table-property-boundary");
  const paragraph=host.locator(`[data-rich-text="${block}"]`);
  await expect(host.locator('[data-rich-text^="probe-text-"]')).toHaveCount(dimensions.cells);
  const baseline=await live.evaluate(({editor},block)=>{
   const documentJson=editor.view().documentJson;
   editor.focus();
   editor.execute({kind:"setSelection",selection:window.sdk.range(block,0)});
   return documentJson;
  },block);
  expect(JSON.parse(baseline)).toEqual(JSON.parse(atLimit));

  await page.keyboard.press("x");
  await expect(paragraph).toHaveText(`x${text}`);
  const edited=await live.evaluate(({editor})=>editor.view().documentJson);
  const expected=JSON.parse(baseline);
  const editedParagraph=path.reduce((node,index)=>node.children[index],expected.root);
  editedParagraph.children[0].text=`x${text}`;
  expect(JSON.parse(edited)).toEqual(expected);

  await page.keyboard.press(process.platform==="darwin"?"Meta+z":"Control+z");
  await expect(paragraph).toHaveText(text);
  const proof=await live.evaluate(async ({editor,errors},{oneOver,extraBlock,baseline,edited})=>{
   const {sdk}=window;
   const checkpoint=editor.checkpointJson(),surface=editor.surface.innerHTML;
   const exactUndo=editor.view().documentJson===baseline;
   let insertCode;
   try{
    editor.execute({kind:"insertBlocks",data:{position:{parent:{kind:"document"},before:null},
     blocks:[{kind:"paragraph",block:extraBlock,text:"",formatsJson:"[]"}]}},false);
   }catch(error){insertCode=error.code;}
   const liveUnchanged=editor.checkpointJson()===checkpoint&&editor.surface.innerHTML===surface;

   const target=document.createElement("div"),sentinel=document.createElement("p");
   sentinel.textContent="Original host contents";
   target.append(sentinel);
   document.body.append(target);
   try{
    const openCode=await sdk.openLocalEditor({host:target,history:"typing-v1",
     initial:{kind:"document",documentJson:oneOver}})
     .then(owner=>{owner.dispose();return null;},error=>error.code);
    const hostUnchanged=target.firstChild===sentinel&&target.childNodes.length===1;
    editor.execute({kind:"redo"},false);
    return {exactUndo,insertCode,openCode,liveUnchanged,hostUnchanged,
     exactRedo:editor.view().documentJson===edited,errors};
   }finally{target.remove();}
  },{oneOver,extraBlock,baseline,edited});
  expect(proof).toEqual({exactUndo:true,insertCode:"breditor_rich.document_limit",openCode:"breditor_rich.document_limit",
   liveUnchanged:true,hostUnchanged:true,exactRedo:true,errors:[]});
 }finally{
  try{await live.evaluate(({editor,host})=>{
   try{editor.dispose();}finally{host.remove();}
  });}finally{await live.dispose();}
 }
}
