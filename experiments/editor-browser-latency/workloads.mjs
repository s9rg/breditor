const paragraphText="Mixed content still surrounds these measured edit paragraphs. ".repeat(4);
const cellText="Table content 🙂";
export const pasteText="Clipboard timing sample. ".repeat(40);
export const candidateInputEngines=Object.freeze(["chromium","firefox","webkit"]);
export const tableBoundaryDimensions=Object.freeze({rows:54,columns:45,cells:2430,propertyValues:10_000});
export const documentEnvelopeDimensions=Object.freeze({
 paragraphs:2048,topLevelBlocks:2048,aggregateTextBytes:8*1024*1024,maxTextLeafBytes:4096,
});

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

function documentEnvelope(content,{paragraphs:count,maxTextLeafBytes}){
 const middle=Math.floor(count/2);
 const passage="The editor keeps the working copy open while the author revises a paragraph. Each sentence flows across the page, and the surrounding text stays in place after Undo. ";
 const body=passage.repeat(Math.ceil(maxTextLeafBytes/passage.length));
 content.root.children=Array.from({length:count},(_,index)=>paragraph(`envelope-${index}`,
  (`Paragraph ${index+1}. `+body).slice(0,maxTextLeafBytes)));
 const target=content.root.children[middle];
 return {block:target.properties["breditor/block-id"],text:target.children[0].text,path:[middle],
  dimensions:{paragraphs:count,topLevelBlocks:content.root.children.length,...summarizeDocumentText(content.root)}};
}

export function summarizeDocumentText(node){
 if(node.kind==="text"){
  const bytes=Buffer.byteLength(node.text);
  return {aggregateTextBytes:bytes,maxTextLeafBytes:bytes};
 }
 let aggregateTextBytes=0,maxTextLeafBytes=0;
 for(const child of node.children){
  const summary=summarizeDocumentText(child);
  aggregateTextBytes+=summary.aggregateTextBytes;
  maxTextLeafBytes=Math.max(maxTextLeafBytes,summary.maxTextLeafBytes);
 }
 return {aggregateTextBytes,maxTextLeafBytes};
}

function table(content,rowCount,columnCount=rowCount){
 const rowIndex=Math.floor(rowCount/2),columnIndex=Math.floor(columnCount/2);
 const index=content.root.children.length;
 const columns=Array.from({length:columnCount},(_,column)=>({id:`probe-col-${column}`,width:120}));
 const rows=Array.from({length:rowCount},(_,row)=>{
  const cells=columns.map(({id},column)=>node("table-cell",`probe-cell-${row}-${column}`,
   [paragraph(`probe-text-${row}-${column}`,cellText)],{"breditor/column-id":id,"breditor/header":row===0}));
  return node("table-row",`probe-row-${row}`,cells,{"breditor/row-id":`probe-row-${row}`});
 });
 content.root.children.push(node("table","probe-table",rows,{
  "breditor/table-id":"probe-grid","breditor/columns":columns,"breditor/merges":[],"breditor/retracted-merges":[],
 }));
 return {block:`probe-text-${rowIndex}-${columnIndex}`,text:cellText,path:[index,rowIndex,columnIndex,0],
  dimensions:{rows:rowCount,columns:columnCount,cells:rowCount*columnCount}};
}

function valueCount(value){
 return value!==null&&typeof value==="object"
  ?1+Object.values(value).reduce((count,child)=>count+valueCount(child),0)
  :1;
}

function propertyCount(properties){
 return Object.values(properties).reduce((count,value)=>count+valueCount(value),0);
}

export function documentPropertyCount(node){
 if(node.kind==="text")return node.formats.reduce((count,format)=>count+propertyCount(format.properties),0);
 return node.children.reduce((count,child)=>count+documentPropertyCount(child),propertyCount(node.properties));
}

export function tablePropertyBoundary(seed){
 const content=JSON.parse(seed);
 const target=table(content,tableBoundaryDimensions.rows,tableBoundaryDimensions.columns);
 const atLimit=JSON.stringify(content);
 const atLimitValues=documentPropertyCount(content.root);
 const extraBlock="table-budget-extra-paragraph";
 content.root.children.push(node("paragraph",extraBlock,[]));
 return {target,extraBlock,atLimit,atLimitValues,oneOver:JSON.stringify(content),
  oneOverValues:documentPropertyCount(content.root)};
}

export const workloads={
 paragraphs:{format:"breditor/installed-input-latency",sizes:[16,128],samples:20,
  engines:["chrome"],prepare:paragraphs},
 // The seeded document admits a 49 × 49 table. A 50 × 50 table in this
 // fixture exceeds the document property-value budget.
 tables:{format:"breditor/installed-table-input-latency",sizes:[8,16,32,49],samples:12,
  engines:["chrome","firefox","webkit"],prepare:table},
 "table-boundary":{
  format:"breditor/installed-table-boundary-input-latency",sizes:[tableBoundaryDimensions],samples:12,
  engines:candidateInputEngines,
  prepare(content,{rows,columns}){
   const target=table(content,rows,columns);
   return {...target,dimensions:{...target.dimensions,propertyValues:documentPropertyCount(content.root)}};
  },
 },
 // The approved V1 budget for paragraph documents up to 64 KB, with the vanilla writing panel off and on
 // (docs/SIZE_BUDGETS.md#approved-v1-performance-budgets, docs/RICH_WRITING_TOOLS.md).
 "writing-panel":{
  format:"breditor/installed-writing-panel-input-latency",sizes:[{paragraphs:128,writingPanel:false},{paragraphs:128,writingPanel:true}],samples:20,
  engines:candidateInputEngines,budgetMs:50,maxDocumentBytes:64*1024,
  prepare(content,{paragraphs:count,writingPanel}){const target=paragraphs(content,count);return {...target,writingPanel,dimensions:{...target.dimensions,writingPanel}};},
 },
 "document-envelope":{
  format:"breditor/installed-document-envelope-input-latency",sizes:[documentEnvelopeDimensions],samples:3,
  engines:candidateInputEngines,prepare:documentEnvelope,
 },
};
