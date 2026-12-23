import {randomUuid} from "@breditor/experimental-rich-content/rendering";
/** Explicit shared V2 controls; prepare original native commands, never a JS document transaction. */
import {id,isProse,property,selectedText,nearestStructuralV2 as nearest,replaceableFlowV2,structuralIntervalV2,taskContext,type ElementNode,type RichInlinePresentation} from "@breditor/experimental-rich-content/rendering";
import {publish,positionAfter,type ActionContext,type SharedIntentContext,type SharedToolbarControl} from "./actions.js";
import {isRichHtmlCommentText,htmlCommentText,canonicalHtmlAttributes,htmlAttributesOf,htmlAttributeTarget,htmlInlineStackAt,richGeneralHtmlBlockElements,richGeneralHtmlInlineElements} from "@breditor/experimental-rich-content/rendering";
import {noteAnchorTarget,selectedNote,richNoteNumbering,isRichNoteId} from "@breditor/experimental-rich-content/rendering";
import {paragraph} from "./actions.js";
import {createStandardSharedToolbarV1} from "./standard_toolbar.js";
import {createSelectionSharedToolbarV1} from "./selection_toolbar.js";
import {indentSharedTasks,outdentSharedTasks} from "./task_actions_v2.js";
import type {SharedRichEditor} from "./core.js";
import {createSharedFlowNavigationControls} from "./flow_controls.js";
import type {SharedSelectionPolicy} from "./types.js";
function oneText(c:SharedIntentContext):ElementNode|undefined {
 const s=c.model.view.selection;return s?.kind==="text"&&s.anchor.block===s.focus.block?selectedText(c.model):undefined;
}
function ordinaryListAllowed(c:SharedIntentContext):boolean {
 const s=c.model.view.selection;if(s?.kind!=="text")return false;
 const a=c.model.textBlocks.findIndex(n=>id(n)===s.anchor.block),f=c.model.textBlocks.findIndex(n=>id(n)===s.focus.block);
 if(a<0||f<0||!c.model.textBlocks.slice(Math.min(a,f),Math.max(a,f)+1).every(isProse))return false;
 return [s.anchor,s.focus].every(point=>{const n=c.model.nodes.get(point.block),parent=c.model.parents.get(point.block);return parent?.type!=="breditor/image"&&!(parent?.type==="breditor/task-item"&&parent.children[0]===n);});
}
export function createStructuralSharedToolbarV2<P extends SharedSelectionPolicy="original">(core:SharedRichEditor<P>,presentation:RichInlinePresentation):readonly SharedToolbarControl<P>[]{
 return structuralSharedControlsForOwner(core,presentation,2);
}
/** Internal composition, not permission for the public V2 constructor to select V3. */
export function structuralSharedControlsForOwner<P extends SharedSelectionPolicy="original">(core:SharedRichEditor<P>,presentation:RichInlinePresentation,language:2|3|4|5|6):readonly SharedToolbarControl<P>[]{
 if(core.richLanguageVersion()!==language)throw Error(`Structural controls require an explicitly selected V${language} owner`);
 const controls:SharedToolbarControl<P>[]=[
  {id:"blockquote",label:"Blockquote",enabled:c=>structuralIntervalV2(c.model)!==undefined,run:c=>{const r=structuralIntervalV2(c.model);if(r)publish(c,[{kind:"wrap_blockquote",data:{first:r.first,last:r.last,wrapper:c.allocate("quote")}}]);}},
  {id:"unquote",label:"Remove quote",enabled:c=>!!nearest(c.model,"blockquote"),run:c=>{const n=nearest(c.model,"blockquote");if(n)publish(c,[{kind:"unwrap_blockquote",data:{wrapper:id(n)}}]);}},
  {id:"code-block",label:"Code block",fields:[{id:"language",label:"Code language",type:"text",maxLength:64},{id:"policy",label:"Inline formatting",type:"select",options:[{value:"reject_formatted",label:"Reject formatted text"},{value:"remove_formats",label:"Remove inline formatting"}]}],enabled:c=>{const n=oneText(c);return !!n&&replaceableFlowV2(c.model,n);},read:c=>{const n=oneText(c);return n?{kind:"uniform",pressed:n.type==="breditor/code-block",values:{language:String(property(n,"language")??""),policy:"reject_formatted"}}:{kind:"unavailable"};},run:(c,_value,fields)=>{const n=oneText(c),policy=fields?.["policy"];if(n&&(policy==="reject_formatted"||policy==="remove_formats"))publish(c,[{kind:"set_code_block",data:{block:id(n),language:fields?.["language"]||null,format_policy:policy}}]);}},
  {id:"code-language",label:"Code language",type:"text",enabled:c=>oneText(c)?.type==="breditor/code-block",value:c=>String(property(oneText(c)!,"language")??""),run:(c,value)=>{const n=oneText(c);if(n?.type==="breditor/code-block"&&value!==undefined)publish(c,[{kind:"set_code_language",data:{block:id(n),language:value||null}}]);}},
  {id:"exit-code",label:"Exit code",shortcut:"enter",enabled:c=>{const s=c.model.view.selection;return core.supportsCodeExit()&&oneText(c)?.type==="breditor/code-block"&&s?.kind==="text"&&s.anchor.offset===s.focus.offset;},run:c=>{c.core.exitCodeBlock(c.allocate("p"),c.revision);}},
  {id:"tasks",label:"Task list",enabled:c=>{const r=structuralIntervalV2(c.model);return !!r&&isProse(r.nodes[0]!);},run:c=>{const r=structuralIntervalV2(c.model);if(r)publish(c,[{kind:"wrap_task_list",data:{first:r.first,last:r.last,container:c.allocate("tasks"),items:r.nodes.filter(isProse).map(()=>({block:c.allocate("task"),checked:false}))}}]);}},
  {id:"untask",label:"Remove task list",enabled:c=>!!nearest(c.model,"task-list"),run:c=>{const n=nearest(c.model,"task-list");if(n)publish(c,[{kind:"unwrap_task_list",data:{container:id(n)}}]);}},
  {id:"task-checked",label:"Task completed",enabled:c=>!!nearest(c.model,"task-item"),read:c=>{const n=nearest(c.model,"task-item");return n?{kind:"uniform",pressed:property(n,"checked")===true}:{kind:"unavailable"};},run:c=>{const n=nearest(c.model,"task-item");if(n)publish(c,[{kind:"set_task_checked",data:{block:id(n),checked:property(n,"checked")!==true}}]);}},
  {id:"horizontal-rule",label:"Horizontal rule",enabled:c=>c.model.view.selection!==null&&c.model.view.selection?.kind!=="document",run:c=>publish(c,[{kind:"insert_horizontal_rule",data:{...positionAfter(c),block:c.allocate("rule")}}])},
  // Rich V6 slice 16: block HTML comments, inserted after the selection's block in its own flow (like a rule).
  ...((core as {supportsHtmlComments?():boolean}).supportsHtmlComments?.()===true?htmlCommentControls<P>():[]),
  // Rich V6 slice 17: General HTML, offering only what this writer's host allowlist admits.
  ...((core as {supportsGeneralHtml?():boolean}).supportsGeneralHtml?.()===true?generalHtmlControls<P>(core as unknown as GeneralHtmlPolicyOwner):[]),
  // Rich V6 slice 18: footnotes and endnotes.
  ...((core as {supportsNotes?():boolean}).supportsNotes?.()===true?noteControls<P>():[]),
 ];
 const standard=(core.supportsSelectionFormatting()?createSelectionSharedToolbarV1(core,presentation):createStandardSharedToolbarV1(core,presentation)).map(control=>{
  if(control.id==="bullet"||control.id==="numbered")return {...control,enabled:(c:ActionContext<P>)=>ordinaryListAllowed(c)&&control.enabled(c)};
  if(control.id==="table")return {...control,enabled:(c:ActionContext<P>)=>{if(c.model.view.selection?.kind==="document")return false;const position=positionAfter(c);let parent=position.parent?c.model.nodes.get(position.parent):undefined;const flow=!parent||["breditor/list-item","breditor/task-item","breditor/blockquote"].includes(parent.type);while(parent){if(parent.type==="breditor/table")return false;parent=c.model.parents.get(id(parent));}return flow;}};
  if(control.id!=="indent"&&control.id!=="outdent")return control;
  const backward=control.id==="outdent";
  return {...control,owner:core,enabled:(c:ActionContext<P>)=>{const t=taskContext(c.model);return t?(backward||t.first>0):control.enabled(c);},run:(c:ActionContext<P>,value?:string,fields?:Readonly<Record<string,string>>)=>{if(!taskContext(c.model)){control.run(c,value,fields);return;}const command=backward?outdentSharedTasks(c):indentSharedTasks(c);if(command)publish(c,[command]);}};
 });
 return Object.freeze([...standard,...controls.map(control=>({...control,owner:core})),...createSharedFlowNavigationControls(core)]);
}

/** Shared notes: insert (anchored on the grapheme before the caret), convert and remove; each is one Undo step. */
function noteControls<P extends SharedSelectionPolicy>():SharedToolbarControl<P>[]{
 const field={id:"text",label:"Note text",type:"text" as const,maxLength:4096};
 const insert=(kind:1|2)=>(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}):void=>{
  const target=noteAnchorTarget(c.model as never);if(!target)throw new TypeError("Place the caret after the text the note refers to");
  const note=`n-${randomUuid().slice(0,8)}`;if(!isRichNoteId(note))throw new TypeError("Invalid note id");
  publish(c,[{kind:"insert_note",data:{block:target.block,offset:target.start,length:target.end-target.start,kind,id:note,note:c.allocate("note"),body:[paragraph(c.allocate("p"),(fields["text"]??"").trim())]}}]);
 };
 return [
  {id:"insert-footnote",label:"Footnote",fields:Object.freeze([field]),enabled:c=>noteAnchorTarget(c.model as never)!==undefined,run:insert(1)},
  {id:"insert-endnote",label:"Endnote",fields:Object.freeze([field]),enabled:c=>noteAnchorTarget(c.model as never)!==undefined,run:insert(2)},
  {id:"convert-note",label:"Convert note",enabled:c=>{const n=selectedNote(c.model as never);return n!==undefined&&richNoteNumbering(c.model.root).notes.has(n.id);},
   run:c=>{const n=selectedNote(c.model as never);if(n)publish(c,[{kind:"convert_note",data:{id:n.id,kind:n.kind===1?2:1}}]);}},
  {id:"remove-note",label:"Remove note",enabled:c=>selectedNote(c.model as never)!==undefined,run:c=>{const n=selectedNote(c.model as never);if(n)publish(c,[{kind:"remove_note",data:{id:n.id}}]);}},
 ];
}

type GeneralHtmlPolicyOwner={generalHtmlPolicy():{readonly elements:readonly string[];readonly attributes:readonly string[]}|null};
function generalHtmlControls<P extends SharedSelectionPolicy>(core:GeneralHtmlPolicyOwner):SharedToolbarControl<P>[]{
 const attributes={id:"attributes",label:"Attributes",type:"text" as const,maxLength:4096,placeholder:"class=\"note\""};
 const allowed=(names:readonly string[]):string[]=>{const policy=core.generalHtmlPolicy();return names.filter(name=>policy?.elements.includes(name)===true);};
 // The offered names follow the live host allowlist each time a form reads them.
 const select=(names:readonly string[])=>({id:"name",label:"Element",type:"select" as const,get options(){return allowed(names).map(value=>({value,label:value}));}});
 const name=(fields:Readonly<Record<string,string>>,names:readonly string[]):string=>{const value=fields["name"]??"";if(!allowed(names).includes(value))throw new TypeError("Choose an allowed HTML element");return value;};
 return [
  {id:"html-block",label:"HTML element",fields:Object.freeze([select(richGeneralHtmlBlockElements),attributes]),enabled:c=>structuralIntervalV2(c.model)!==undefined&&allowed(richGeneralHtmlBlockElements).length>0,
   run:(c,_value,fields={})=>{const r=structuralIntervalV2(c.model);if(r)publish(c,[{kind:"wrap_html_block",data:{first:r.first,last:r.last,wrapper:c.allocate("html"),name:name(fields,richGeneralHtmlBlockElements),attributes:canonicalHtmlAttributes(fields["attributes"]??"")}}]);}},
  {id:"unwrap-html-block",label:"Remove HTML element",enabled:c=>!!nearest(c.model,"html-block"),run:c=>{const n=nearest(c.model,"html-block");if(n)publish(c,[{kind:"unwrap_html_block",data:{wrapper:id(n)}}]);}},
  {id:"html-attributes",label:"HTML attributes",fields:Object.freeze([attributes]),enabled:c=>htmlAttributeTarget(c.model)!==undefined&&(core.generalHtmlPolicy()?.attributes.length??0)>0,
   read:c=>{const node=htmlAttributeTarget(c.model);return node?{kind:"uniform",values:{attributes:htmlAttributesOf(node)??""}}:{kind:"unavailable"};},
   run:(c,_value,fields={})=>{const node=htmlAttributeTarget(c.model);if(node)publish(c,[{kind:"set_html_attributes",data:{block:id(node),attributes:canonicalHtmlAttributes(fields["attributes"]??"")}}]);}},
  {id:"html-inline",label:"Inline HTML element",fields:Object.freeze([select(richGeneralHtmlInlineElements),attributes]),enabled:c=>c.model.view.selection?.kind==="text"&&allowed(richGeneralHtmlInlineElements).length>0,
   run:(c,_value,fields={})=>{const list=canonicalHtmlAttributes(fields["attributes"]??"");c.core.setHtmlInline(`<${name(fields,richGeneralHtmlInlineElements)}${list?` ${list}`:""}>`,c.revision);}},
  {id:"remove-html-inline",label:"Remove inline HTML element",enabled:c=>htmlInlineStackAt(c.model)!==undefined,run:c=>{c.core.setHtmlInline(null,c.revision);}},
 ];
}

function htmlCommentControls<P extends SharedSelectionPolicy>():SharedToolbarControl<P>[]{
 const field=Object.freeze([{id:"text",label:"Comment",type:"text" as const,maxLength:4096}]);
 const data=(fields:Readonly<Record<string,string>>):string=>{const text=fields["text"]??"";if(!isRichHtmlCommentText(text))throw new TypeError("Comment text cannot contain -->, <!-- or control characters");return text;};
 const selected=(c:ActionContext<P>):ElementNode|undefined=>{const s=c.model.view.selection,node=s?.kind==="node"?c.model.nodes.get(s.block):undefined;return node?.type==="breditor/html-comment"?node:undefined;};
 return [
  {id:"html-comment",label:"HTML comment",fields:field,enabled:c=>c.model.view.selection!==null&&c.model.view.selection?.kind!=="document",
   run:(c,_value,fields={})=>publish(c,[{kind:"insert_html_comment",data:{...positionAfter(c),block:c.allocate("comment"),text:data(fields)}}])},
  {id:"edit-html-comment",label:"Edit HTML comment",fields:field,enabled:c=>selected(c)!==undefined,
   read:c=>{const node=selected(c);return node?{kind:"uniform",values:{text:htmlCommentText(node)}}:{kind:"unavailable"};},
   run:(c,_value,fields={})=>{const node=selected(c);if(node)publish(c,[{kind:"set_html_comment_text",data:{block:id(node),text:data(fields)}}]);}},
 ];
}
