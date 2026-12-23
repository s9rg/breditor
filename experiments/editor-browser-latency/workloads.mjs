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

// Opt-in workloads at the document, property and history limits that had no browser record
// (docs/archive/qualification/2026-12-21-supported-limit-coverage.json).
const MiB=1024*1024;
export const encodedDocumentBoundaryDimensions=Object.freeze({encodedBytes:16*MiB});
export const nodeDepthBoundaryDimensions=Object.freeze({nodeDepth:64,loadedTextDepth:62,blockquoteLevels:62});
export const propertyBoundaryDimensions=Object.freeze({propertyStringBytes:MiB,formatsOnTargetLeaf:12,identityBytes:120});
export const checkpointBoundaryDimensions=Object.freeze({checkpointBytes:16*MiB,historyEntries:8});
export const commandGroupBoundaryDimensions=Object.freeze({steps:64,paragraphs:128});
// Every property-free standard inline format except superscript, which conflicts with subscript.
const plainFormats=["breditor/strong","breditor-inline/italic","breditor-inline/underline","breditor-inline/strike",
 "breditor-inline/code","breditor-inline/subscript"].sort().map(type=>({type,properties:{}}));
// All twelve standard inline formats: the most distinct format kinds one leaf can carry in the rich schema.
export const allStandardFormats=Object.freeze([
 ["breditor-inline/background-color",{"breditor-inline/rgb24":0xfff3b0}],["breditor-inline/code",{}],
 ["breditor-inline/font-family",{"breditor-inline/family":2}],["breditor-inline/italic",{}],
 ["breditor-inline/link",{"breditor-inline/href":"https://example.com/limits","breditor-inline/new-window":false}],
 ["breditor-inline/strike",{}],["breditor-inline/subscript",{}],["breditor-inline/superscript",{}],
 ["breditor-inline/text-color",{"breditor-inline/rgb24":0x1f3a5f}],["breditor-inline/text-size",{"breditor-inline/pixels":16}],
 ["breditor-inline/underline",{}],["breditor/strong",{}],
].map(([type,properties])=>Object.freeze({type,properties})));
const prose="The editor keeps the working copy open while the author revises a paragraph. ";

/** Encoded bytes of a Document V2 envelope, as the editor reads and writes it (compact JSON). */
export const encodedBytes=content=>Buffer.byteLength(JSON.stringify(content));

/**
 * Formatted prose of `paragraphs` paragraphs, alternating plain and six-format runs, then filled with
 * plain letters until the encoded envelope is exactly `targetBytes`. The fill goes to the first run of
 * each filler paragraph, at most `fillPerRun` bytes each, so no text leaf nears its own limit.
 */
function formattedProse(content,{targetBytes,paragraphs:count=512,runs=88,fillPerRun=4096,prefix="encoded"}){
 const start=content.root.children.length;
 const target=paragraph(`${prefix}-target`,"Opening run. ".repeat(160));
 target.children.push({kind:"text",text:"formatted",formats:plainFormats},{kind:"text",text:" tail",formats:[]});
 content.root.children.push(target);
 for(let index=0;index<count;index++){
  content.root.children.push(node("paragraph",`${prefix}-${index}`,Array.from({length:runs},(_,run)=>({kind:"text",
   text:`${prose.repeat(2).slice(0,150)} ${index}.${run} `,formats:run%2?plainFormats:[]}))));
 }
 const filler=content.root.children.slice(start+1);
 fill(filler,targetBytes-encodedBytes(content),fillPerRun);
 return {block:`${prefix}-target`,text:target.children.map(child=>child.text).join(""),path:[start],filler};
}

/** Append `bytes` ASCII letters across the first runs of `blocks`; each letter adds one encoded byte. */
export function fill(blocks,bytes,perRun=4096){
 if(bytes<0)throw Error(`The workload is already ${-bytes} bytes over its target`);
 for(const block of blocks){
  if(bytes===0)return;
  const add=Math.min(bytes,perRun);
  block.children[0].text+="x".repeat(add);bytes-=add;
 }
 if(bytes)throw Error("Not enough filler paragraphs");
}

function encodedDocumentBoundary(content,{encodedBytes:targetBytes}){
 const {filler,...target}=formattedProse(content,{targetBytes});
 return {...target,dimensions:{encodedBytes:encodedBytes(content),...documentNodeSummary(content.root),
  ...summarizeDocumentText(content.root),propertyValues:documentPropertyCount(content.root)}};
}

/** One letter past the encoded limit, in a filler run away from the measured paragraph. */
export function encodedDocumentOverflow(atLimit){
 const content=JSON.parse(atLimit);
 content.root.children.at(-1).children[0].text+="x";
 return JSON.stringify(content);
}

function blockquotes(levels,inner){
 let value=inner;
 for(let level=levels;level>=1;level--)value=node("blockquote",`depth-quote-${level}`,[value]);
 return value;
}

/**
 * 60 nested blockquotes around a paragraph whose text is at node depth 62 (the deepest a Document V2
 * load admitted when the workload was first recorded). The workload then wraps the paragraph twice with
 * `wrapBlockquote`, so the measured text leaf is at the supported depth of 64 (62 blockquotes), and
 * checks that this depth-64 document reopens from its own Document V2 JSON.
 */
function nodeDepthBoundary(content){
 const block="depth-target",text="The deepest paragraph keeps its words while the quotes around it nest further. ";
 content.root.children.push(blockquotes(60,paragraph(block,text)));
 return {block,text,
  commands:[0,1].map(index=>({kind:"wrapBlockquote",data:{first:block,last:block,wrapper:`depth-wrap-${index}`}})),
  overflowCommand:{kind:"wrapBlockquote",data:{first:block,last:block,wrapper:"depth-wrap-2"}},
  dimensions:{loadedTextDepth:maxDepth(content.root),blockquoteLevelsLoaded:60,blockquoteLevelsMeasured:62}};
}

export function maxDepth(node,depth=0){
 return node.kind==="text"?depth:node.children.reduce((deepest,child)=>Math.max(deepest,maxDepth(child,depth+1)),depth);
}

/** Path of the element whose block identity is `block`. */
export function blockPath(node,block,path=[]){
 if(node.kind!=="element")return null;
 if(node.properties["breditor/block-id"]===block)return path;
 for(const [index,child] of node.children.entries()){
  const found=blockPath(child,block,[...path,index]);
  if(found)return found;
 }
 return null;
}

/** One-past depth: three more blockquotes around the loaded 60 put a text leaf at depth 65. */
export function nodeDepthOverflow(loadedContent){
 const content=structuredClone(loadedContent);
 const index=content.root.children.findIndex(child=>child.properties["breditor/block-id"]==="depth-quote-1");
 content.root.children[index]=blockquotes(3,content.root.children[index]);
 for(const [level,quote] of [content.root.children[index],content.root.children[index].children[0],
  content.root.children[index].children[0].children[0]].entries())quote.properties["breditor/block-id"]=`depth-outer-${level}`;
 return content;
}

function stringBytes(value){
 if(typeof value==="string")return Buffer.byteLength(value);
 return value!==null&&typeof value==="object"?Object.values(value).reduce((total,child)=>total+stringBytes(child),0):0;
}

/** UTF-8 property string bytes of every element and format property, as DocumentLimits counts them. */
export function documentPropertyStringBytes(node){
 if(node.kind==="text")return node.formats.reduce((total,format)=>total+stringBytes(format.properties),0);
 return node.children.reduce((total,child)=>total+documentPropertyStringBytes(child),stringBytes(node.properties));
}

const identity=(index,bytes)=>{
 const head=`identity-${index}-`;
 return (head+"0123456789abcdefghijklmnopqrstuvwxyz".repeat(4)).slice(0,bytes);
};

/**
 * A leaf carrying all twelve standard inline formats, and long host block identities until the
 * document's property strings total exactly 1 MiB. Identities are 120 bytes; the last one is shorter.
 */
function propertyBoundary(content,{propertyStringBytes:target,identityBytes}){
 const block="property-target",text="Every standard inline format applies to this run of text at once. ";
 content.root.children.push(node("paragraph",block,[{kind:"text",text,formats:allStandardFormats.map(format=>structuredClone(format))}]));
 const path=[content.root.children.length-1];
 const needed=target-documentPropertyStringBytes(content.root);
 const full=Math.ceil(needed/identityBytes)-1,last=needed-full*identityBytes;
 for(let index=0;index<=full;index++){
  content.root.children.push(paragraph(identity(index,index<full?identityBytes:last),`Identity-heavy paragraph ${index+1}.`));
 }
 return {block,text,path,dimensions:{propertyStringBytes:documentPropertyStringBytes(content.root),
  propertyValues:documentPropertyCount(content.root),identityParagraphs:full+1,lastIdentityBytes:last,
  formatsOnTargetLeaf:allStandardFormats.length,...documentNodeSummary(content.root)}};
}

/**
 * Refusal documents for the property and format limits. The aggregate one-past document lengthens one
 * identity of the at-limit document by a byte. The others add one extra paragraph to the seed document,
 * so only the named limit is exceeded. The at-limit documents show the limit itself is not
 * reachable through the closed rich schema (unknown format kinds or properties): they are refused as
 * schema errors, not as limits.
 */
export function propertyBoundaryDocuments(atLimit,seed){
 const make=(mutate,base=seed)=>{const content=JSON.parse(base);mutate(content.root);return JSON.stringify(content);};
 const extra=(properties={},formats=[])=>node("paragraph","property-extra",[{kind:"text",text:"extra",formats}],properties);
 const formats=count=>Array.from({length:count},(_,index)=>({type:`example/format-${String(index).padStart(2,"0")}`,properties:{}}));
 const properties=count=>Object.fromEntries(Array.from({length:count},(_,index)=>[`example/property-${String(index).padStart(3,"0")}`,index]));
 const nested=depth=>{let value="leaf";for(let level=0;level<depth;level++)value=[value];return value;};
 const lastIdentity=root=>root.children.findLast(child=>String(child.properties["breditor/block-id"]).startsWith("identity-"));
 return {
  limit:{
   "1048577 property string bytes":make(root=>{const last=lastIdentity(root);last.properties["breditor/block-id"]+="x";},atLimit),
   "33 formats on one text leaf":make(root=>root.children.push(extra({},formats(33)))),
   "129 properties on one element":make(root=>root.children.push(extra(properties(128)))),
   "property value depth 33":make(root=>root.children.push(extra({"example/nested":nested(33)}))),
   "65537-byte property string":make(root=>root.children.push(extra({"example/text":"x".repeat(65_537)}))),
  },
  schema:{
   "32 formats on one text leaf":make(root=>root.children.push(extra({},formats(32)))),
   "128 properties on one element":make(root=>root.children.push(extra(properties(127)))),
   "property value depth 32":make(root=>root.children.push(extra({"example/nested":nested(32)}))),
   "65536-byte property string":make(root=>root.children.push(extra({"example/text":"x".repeat(65_536)}))),
  },
 };
}

/** The checkpoint base: formatted prose sized so that, after the history edits, the checkpoint is ~16 MiB. */
function checkpointBoundary(content,{checkpointBytes}){
 // The typing checkpoint wraps the base document and its history; 300 KiB below the budget leaves room.
 const {filler,...target}=formattedProse(content,{targetBytes:checkpointBytes-300*1024,prefix:"checkpoint"});
 return {...target,checkpoint:true,dimensions:{...documentNodeSummary(content.root),propertyValues:documentPropertyCount(content.root)}};
}

function commandGroupBoundary(content,{steps,paragraphs:count}){
 const target=paragraphs(content,count);
 return {...target,blocks:Array.from({length:steps},(_,index)=>`input-latency-${index}`),
  dimensions:{...target.dimensions,steps}};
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

// Live local Undo capacity (default 100, maximum 10,000 entries) and the 1,000-entry checkpoint history
// (docs/SUPPORTED_LIMITS.md#history), at each limit and one past (undo-capacity.spec.mjs). A 128-paragraph
// document of paragraph prose, plus one measured paragraph whose first five characters each edit replaces.
export const undoCapacityDimensions=Object.freeze({paragraphs:128,defaultCapacity:100,maximumCapacity:10_000,checkpointEntries:1_000});
export const undoCapacityBlock="undo-capacity";
/** The five-character ordinal that edit `ordinal` writes at the start of the measured paragraph. */
export const undoCapacityOrdinal=ordinal=>String(ordinal).padStart(5,"0");
export function undoCapacityDocument(seed){
 const content=JSON.parse(seed);
 content.root.children=[];
 paragraphs(content,undoCapacityDimensions.paragraphs);
 const middle=Math.floor(undoCapacityDimensions.paragraphs/2);
 content.root.children.splice(middle,0,paragraph(undoCapacityBlock,undoCapacityOrdinal(0)+" "+paragraphText));
 return {documentJson:JSON.stringify(content),text:undoCapacityOrdinal(0)+" "+paragraphText,
  dimensions:{paragraphs:undoCapacityDimensions.paragraphs+1,topLevelBlocks:content.root.children.length,
   documentBytes:Buffer.byteLength(JSON.stringify(content))}};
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
 "encoded-document-boundary":{
  format:"breditor/installed-encoded-document-boundary-input-latency",sizes:[encodedDocumentBoundaryDimensions],samples:3,
  engines:candidateInputEngines,lengthPreserving:true,timeoutMs:900_000,prepare:encodedDocumentBoundary,
 },
 "node-depth-boundary":{
  format:"breditor/installed-node-depth-boundary-input-latency",sizes:[nodeDepthBoundaryDimensions],samples:3,
  engines:candidateInputEngines,richLanguage:2,timeoutMs:600_000,prepare:nodeDepthBoundary,
 },
 "property-boundary":{
  format:"breditor/installed-property-boundary-input-latency",sizes:[propertyBoundaryDimensions],samples:3,
  engines:candidateInputEngines,timeoutMs:600_000,prepare:propertyBoundary,
 },
 "checkpoint-boundary":{
  format:"breditor/installed-checkpoint-boundary-input-latency",sizes:[checkpointBoundaryDimensions],samples:3,
  engines:candidateInputEngines,timeoutMs:900_000,prepare:checkpointBoundary,
 },
 "command-group-boundary":{
  format:"breditor/installed-command-group-boundary-latency",sizes:[commandGroupBoundaryDimensions],samples:3,
  engines:candidateInputEngines,timeoutMs:600_000,prepare:commandGroupBoundary,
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
 // Live Undo capacity at 100 and 10,000 entries and the 1,000-entry checkpoint history (undo-capacity.spec.mjs).
 "undo-capacity":{format:"breditor/installed-undo-capacity-latency",engines:candidateInputEngines,samples:12,timeoutMs:3_600_000},
};
