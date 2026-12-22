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

// Opt-in workloads at the remaining supported document and table limits in docs/SUPPORTED_LIMITS.md.
// They are not part of the candidate input profile (installedInputWorkloads).
export const textLeafBoundaryDimensions=Object.freeze({textLeafBytes:1024*1024});
export const nodeBoundaryDimensions=Object.freeze({nodes:100_000,maxChildrenPerElement:10_000});
export const tableShapeBoundaries=Object.freeze([
 Object.freeze({rows:256,columns:9}),Object.freeze({rows:18,columns:128}),
]);

/** Count elements and text nodes, including the root, as DocumentLimits does. */
export function documentNodeSummary(node){
 if(node.kind==="text")return {nodes:1,maxChildrenPerElement:0};
 let nodes=1,maxChildrenPerElement=node.children.length;
 for(const child of node.children){
  const summary=documentNodeSummary(child);
  nodes+=summary.nodes;
  maxChildrenPerElement=Math.max(maxChildrenPerElement,summary.maxChildrenPerElement);
 }
 return {nodes,maxChildrenPerElement};
}

function textLeafBoundary(content,{textLeafBytes}){
 const passage="One long paragraph holds the whole chapter while the author keeps revising its opening sentence. ";
 const text=passage.repeat(Math.ceil(textLeafBytes/passage.length)).slice(0,textLeafBytes);
 const target=paragraph("text-leaf-boundary",text);
 content.root.children.push(target);
 return {block:"text-leaf-boundary",text,path:[content.root.children.length-1],
  dimensions:{...summarizeDocumentText(content.root),textLeafBytes:Buffer.byteLength(text)}};
}

// Alternating plain and strong runs keep adjacent text nodes distinct, so every run is one node.
function runs(count,first=0){
 return Array.from({length:count},(_,index)=>({kind:"text",text:`run ${first+index} `,
  formats:(first+index)%2?[{type:"breditor/strong",properties:{}}]:[]}));
}

function nodeBoundary(content,{nodes,maxChildrenPerElement}){
 const full=[];
 let remaining=nodes-documentNodeSummary(content.root).nodes;
 while(remaining>maxChildrenPerElement+1){
  full.push(maxChildrenPerElement);remaining-=maxChildrenPerElement+1;
 }
 const counts=[...full,remaining-1];
 const start=content.root.children.length;
 content.root.children.push(...counts.map((count,index)=>node("paragraph",`node-boundary-${index}`,runs(count))));
 const middle=Math.floor(full.length/2),target=content.root.children[start+middle];
 return {block:target.properties["breditor/block-id"],text:target.children.map(child=>child.text).join(""),
  path:[start+middle],dimensions:{...documentNodeSummary(content.root),paragraphs:counts.length,
   propertyValues:documentPropertyCount(content.root)}};
}

/** One-past variants: one more node anywhere, or one more child with the node count unchanged. */
export function nodeBoundaryOverflows(atLimit){
 const nodes=JSON.parse(atLimit),children=JSON.parse(atLimit);
 const last=nodes.root.children.at(-1);
 last.children.push(...runs(1,last.children.length));
 const shorter=children.root.children.at(-1),full=children.root.children.find(block=>block.children.length===nodeBoundaryDimensions.maxChildrenPerElement);
 shorter.children.pop();
 full.children.push(...runs(1,full.children.length));
 return {nodes:JSON.stringify(nodes),children:JSON.stringify(children)};
}

// Table merge records and retractions (RichTableLimits: 256 each). The records capture the whole table
// context, as mergeTableCells writes them (8 x 8 here), and repeat one merge over the first two header cells: the saved
// result of repeated merge and split. The first variant keeps the last merge active.
export const mergeBoundaryDimensions=Object.freeze([
 Object.freeze({mergeRecords:256,retractedMerges:255}),Object.freeze({mergeRecords:256,retractedMerges:256}),
]);
const mergeTableSize=8;

export function mergeRecord(index,rows=mergeTableSize,columns=mergeTableSize){
 // Canonical documents keep object keys sorted, as mergeTableCells writes them.
 return {columns:Array.from({length:columns},(_,column)=>`probe-col-${column}`),counter:String(index),
  "first-column":"probe-col-0","first-row":"probe-row-0",id:`merge-${String(index).padStart(3,"0")}`,lamport:String(index+1),
  "last-column":"probe-col-1","last-row":"probe-row-0",rows:Array.from({length:rows},(_,row)=>`probe-row-${row}`),writer:"1"};
}

/** Set the merge records and retractions of the probe table; retractions are the oldest records. */
export function setMerges(content,records,retracted){
 const grid=content.root.children.find(block=>block.properties["breditor/table-id"]==="probe-grid");
 grid.properties["breditor/merges"]=Array.from({length:records},(_,index)=>mergeRecord(index));
 grid.properties["breditor/retracted-merges"]=Array.from({length:retracted},(_,index)=>mergeRecord(index).id);
}

function mergeBoundary(content,{mergeRecords,retractedMerges}){
 const target=table(content,mergeTableSize,mergeTableSize);
 setMerges(content,mergeRecords,retractedMerges);
 return {...target,mergeBoundary:true,dimensions:{...target.dimensions,mergeRecords,retractedMerges,
  activeMerges:mergeRecords-retractedMerges,propertyValues:documentPropertyCount(content.root)}};
}

// Image nodes in one document (RICH_MAX_DOCUMENT_IMAGES = 1,024, enforced on growth only). The seed holds one
// image in its table; the workload adds top-level images bound to one host-resolved raster up to the limit.
export const imageCountDimensions=Object.freeze({images:1024});

export function countImages(node){
 if(node.kind==="text")return 0;
 return node.children.reduce((count,child)=>count+countImages(child),node.type==="breditor/image"?1:0);
}

export function imageNode(index,asset){
 return node("image",`image-count-${index}`,[],{"breditor/image-id":`image-count-image-${index}`,"breditor/asset-id":asset,
  "breditor/asset-generation":`image-count-generation-${index}`,"breditor/decorative":false,"breditor/alt-text":`Figure ${index+1}`});
}

export const imageCountAsset="sha256:image-count-fixture";
function imageCountBoundary(content,{images}){
 const existing=countImages(content.root);
 content.root.children.push(...Array.from({length:images-existing},(_,index)=>imageNode(index,imageCountAsset)));
 const target=paragraph("image-count-text",paragraphText);
 content.root.children.push(target);
 return {block:"image-count-text",text:paragraphText,path:[content.root.children.length-1],imageBoundary:true,
  dimensions:{images:countImages(content.root),hostResolvedImages:images-existing,topLevelBlocks:content.root.children.length,
   propertyValues:documentPropertyCount(content.root)}};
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
 "text-leaf-boundary":{
  format:"breditor/installed-text-leaf-boundary-input-latency",sizes:[textLeafBoundaryDimensions],samples:3,
  engines:candidateInputEngines,lengthPreserving:true,timeoutMs:600_000,prepare:textLeafBoundary,
 },
 "node-boundary":{
  format:"breditor/installed-node-boundary-input-latency",sizes:[nodeBoundaryDimensions],samples:3,
  engines:candidateInputEngines,timeoutMs:600_000,prepare:nodeBoundary,
 },
 "table-shape-boundary":{
  format:"breditor/installed-table-shape-boundary-input-latency",sizes:tableShapeBoundaries,samples:12,
  engines:candidateInputEngines,
  prepare(content,{rows,columns}){
   const target=table(content,rows,columns);
   return {...target,dimensions:{...target.dimensions,propertyValues:documentPropertyCount(content.root)}};
  },
 },
 "table-merge-boundary":{
  format:"breditor/installed-table-merge-boundary-input-latency",sizes:mergeBoundaryDimensions,samples:12,
  engines:candidateInputEngines,prepare:mergeBoundary,
 },
 "image-count-boundary":{
  format:"breditor/installed-image-count-boundary-input-latency",sizes:[imageCountDimensions],samples:12,
  engines:candidateInputEngines,timeoutMs:600_000,prepare:imageCountBoundary,
 },
 // Image decode, stored-byte and per-insertion limits, and paste and command request limits (media-limits.spec.mjs).
 "media-limits":{format:"breditor/installed-media-request-limits",engines:candidateInputEngines,timeoutMs:900_000},
};
