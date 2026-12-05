const paragraphText="Mixed content still surrounds these measured edit paragraphs. ".repeat(4);
const cellText="Table content 🙂";
export const pasteText="Clipboard timing sample. ".repeat(40);
export const candidateInputEngines=Object.freeze(["chromium","firefox","webkit"]);

function node(kind,block,children,properties={}){
 const entries=Object.entries({"breditor/block-id":block,...properties});
 entries.sort(([left],[right])=>left<right?-1:Number(left>right));
 return {kind:"element",type:`breditor/${kind}`,entityId:null,
  properties:Object.fromEntries(entries),children};
}

function paragraph(block,text){
 return node("paragraph",block,[{kind:"text",text,formats:[]}]);
}

function paragraphs(content,count){
 const start=content.root.children.length;
 const middle=Math.floor(count/2);
 content.root.children.push(...Array.from({length:count},(_,index)=>paragraph(`input-latency-${index}`,paragraphText)));
 return {block:`input-latency-${middle}`,text:paragraphText,path:[start+middle],
  dimensions:{paragraphs:count,topLevelBlocks:content.root.children.length}};
}

function table(content,side){
 const middle=Math.floor(side/2);
 const index=content.root.children.length;
 const columns=Array.from({length:side},(_,column)=>({id:`probe-col-${column}`,width:120}));
 const rows=Array.from({length:side},(_,row)=>{
  const cells=columns.map(({id},column)=>node("table-cell",`probe-cell-${row}-${column}`,
   [paragraph(`probe-text-${row}-${column}`,cellText)],{"breditor/column-id":id,"breditor/header":row===0}));
  return node("table-row",`probe-row-${row}`,cells,{"breditor/row-id":`probe-row-${row}`});
 });
 content.root.children.push(node("table","probe-table",rows,{
  "breditor/table-id":"probe-grid","breditor/columns":columns,"breditor/merges":[],"breditor/retracted-merges":[],
 }));
 return {block:`probe-text-${middle}-${middle}`,text:cellText,path:[index,middle,middle,0],
  dimensions:{rows:side,columns:side,cells:side*side}};
}

export const workloads={
 paragraphs:{format:"breditor/installed-input-latency",sizes:[16,128],samples:20,
  engines:["chrome"],prepare:paragraphs},
 // The seeded document admits a 49 × 49 table. A 50 × 50 table in this
 // fixture exceeds the document property-value budget.
 tables:{format:"breditor/installed-table-input-latency",sizes:[8,16,32,49],samples:12,
  engines:["chrome","firefox","webkit"],prepare:table},
};
