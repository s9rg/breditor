/**
 * @internal Framework-neutral versions panel for the document server's version catalog
 * (docs/DOCUMENT_SERVER_API.md#versions): list versions, preview a restore, restore at the previewed
 * revision, save the current content as a named version and, for the owner, enable the catalog. The
 * host supplies the client (normally {@link createDocumentVersionsClient}) and the permissions it
 * knows the caller has; the server still checks every request. Not exported from a public route yet.
 */
import {DocumentServerError,type DocumentVersionEntry,type DocumentVersionRestorePreview,type DocumentVersionsClient,type DocumentVersionsPage} from "./document_versions_client.js";

export interface DocumentVersionsPanelStrings{
 label:string;name:string;author:string;saved:string;actions:string;
 preview:string;previewVersion:string;restore:string;restoreVersion:string;loadMore:string;
 loading:string;empty:string;disabled:string;enable:string;
 saveLabel:string;saveName:string;save:string;saved_:string;nameRequired:string;
 previewSummary:string;previewIdentical:string;previewUnchanged:string;restoreOff:string;
 restored:string;restoredUnchanged:string;stale:string;
 publishDisabled:string;catalogFull:string;notEnabled:string;forbidden:string;failed:string;
}
export const documentVersionsPanelStringsEn:DocumentVersionsPanelStrings={
 label:"Versions",name:"Name",author:"Author",saved:"Saved",actions:"Actions",
 preview:"Preview",previewVersion:"Preview restoring {name}",restore:"Restore",restoreVersion:"Restore {name}",loadMore:"Show more versions",
 loading:"Loading versions…",empty:"No versions yet.",disabled:"Versions are not enabled for this document.",enable:"Enable versions",
 saveLabel:"Save a version",saveName:"Version name",save:"Save version",saved_:"Saved version {name}.",nameRequired:"Enter a version name.",
 previewSummary:"Restoring {name} changes {changes} items: {added} added, {removed} removed, {modified} changed.",
 previewIdentical:"{name} has the same content as the current document, with different block identities.",
 previewUnchanged:"{name} matches the current document. Restoring changes nothing.",
 restoreOff:"Restoring versions is not enabled on this server.",
 restored:"Restored {name}.",restoredUnchanged:"{name} already matches the current document.",
 stale:"The document changed after the preview. Preview again before restoring.",
 publishDisabled:"Saving versions is not enabled on this server.",catalogFull:"The version catalog is full.",
 notEnabled:"Versions are not enabled for this document.",forbidden:"You do not have permission to do that.",
 failed:"Could not complete the request: {error}",
};
export interface DocumentVersionsPanelOptions{
 client:DocumentVersionsClient;
 /** Show "Save version" (the server needs `versions.publish` and an Editor caller). */
 canPublish?:boolean;
 /** Show "Restore" (the server needs `versions.restore` and an Editor caller). */
 canRestore?:boolean;
 /** Offer "Enable versions" on a room without a catalog (owner only, `versions.publish`). */
 canEnable?:boolean;
 /** Format `createdAtMs` (Unix milliseconds, decimal string); defaults to the host locale. */
 formatTime?(createdAtMs:string):string;
 ui?:Partial<DocumentVersionsPanelStrings>;
}
export interface DocumentVersionsPanel{
 /** Re-read the first page; resolves when rendered (errors go to the status region). */
 refresh():Promise<void>;
 destroy():void;
}

const fill=(text:string,values:Record<string,string|number>)=>text.replace(/\{(\w+)\}/g,(match,key:string)=>key in values?String(values[key]):match);
const defaultTime=(ms:string)=>{const value=Number(ms);return Number.isFinite(value)?new Date(value).toLocaleString():ms;};

export function mountDocumentVersionsPanel(host:HTMLElement,options:DocumentVersionsPanelOptions):DocumentVersionsPanel{
 const ui={...documentVersionsPanelStringsEn,...options.ui};
 const client=options.client,formatTime=options.formatTime??defaultTime;
 const doc=host.ownerDocument;
 const element=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const node=doc.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
 const button=(text:string,label?:string)=>{const node=element("button",text);node.type="button";if(label)node.setAttribute("aria-label",label);return node;};
 const root=element("section");root.className="breditor-document-versions";root.setAttribute("aria-label",ui.label);root.tabIndex=-1;
 const heading=element("h2",ui.label);
 const table=element("table"),caption=element("caption",ui.label),head=element("thead"),headRow=element("tr"),body=element("tbody");
 for(const text of [ui.name,ui.author,ui.saved,ui.actions]){const th=element("th",text);th.scope="col";headRow.append(th);}
 head.append(headRow);table.append(caption,head,body);
 const notice=element("p");notice.className="breditor-document-versions-notice";
 const enable=button(ui.enable);enable.hidden=true;
 const more=button(ui.loadMore);more.hidden=true;
 const preview=element("div");preview.className="breditor-document-versions-preview";preview.hidden=true;preview.tabIndex=-1;
 const previewText=element("p"),restore=button(ui.restore);preview.append(previewText,restore);
 const form=element("form");form.className="breditor-document-versions-save";
 const label=element("label",ui.saveName),input=element("input"),save=element("button",ui.save);
 input.type="text";input.maxLength=256;input.id=`breditor-version-name-${Math.random().toString(36).slice(2)}`;label.htmlFor=input.id;save.type="submit";
 const legend=element("h3",ui.saveLabel);form.append(legend,label,input,save);
 const status=element("p");status.setAttribute("role","status");status.setAttribute("aria-live","polite");
 table.hidden=true;form.hidden=true;
 root.append(heading,notice,enable,table,more,preview,form,status);host.append(root);

 let pending=false,destroyed=false,versions:DocumentVersionEntry[]=[],cursor:string|null=null;
 let previewed:{entry:DocumentVersionEntry;result:DocumentVersionRestorePreview}|undefined;
 const setBusy=(busy:boolean)=>{pending=busy;root.setAttribute("aria-busy",String(busy));
  for(const control of root.querySelectorAll<HTMLButtonElement|HTMLInputElement>("button,input"))control.disabled=busy;};
 const explain=(error:unknown):string=>{
  if(error instanceof DocumentServerError){
   switch(error.code){
    case "stale_revision":return ui.stale;
    case "version_publish_disabled":return ui.publishDisabled;
    case "version_restore_disabled":return ui.restoreOff;
    case "version_catalog_full":return ui.catalogFull;
    case "versions_not_enabled":return ui.notEnabled;
    case "permission_denied":return ui.forbidden;
    default:return fill(ui.failed,{error:error.code});
   }
  }
  return fill(ui.failed,{error:error instanceof Error?error.message:String(error)});
 };
 const clearPreview=()=>{previewed=undefined;preview.hidden=true;previewText.textContent="";};
 const render=(page:DocumentVersionsPage|undefined)=>{
  body.replaceChildren();
  const enabled=page?.enabled??true;
  notice.textContent=!enabled?ui.disabled:versions.length===0?ui.empty:"";
  enable.hidden=enabled||options.canEnable!==true;
  table.hidden=!enabled||versions.length===0;
  more.hidden=cursor===null;
  form.hidden=options.canPublish!==true||!enabled;
  for(const version of versions){
   const row=element("tr");row.dataset["version"]=version.id;
   const name=element("th",version.name);name.scope="row";
   const actions=element("td");
   const show=button(ui.preview,fill(ui.previewVersion,{name:version.name}));show.dataset["action"]="preview";
   show.addEventListener("click",()=>{void showPreview(version);});
   actions.append(show);
   row.append(name,element("td",version.author),element("td",formatTime(version.createdAtMs)),actions);
   body.append(row);
  }
 };
 /** Run one request with the controls disabled; focus returns to `focus()` (or the panel) afterwards. */
 const run=async(work:()=>Promise<void>,focus?:()=>HTMLElement|null|undefined)=>{
  if(pending||destroyed)return;
  const hadFocus=root.contains(doc.activeElement);
  setBusy(true);
  try{await work();}
  catch(error){if(destroyed)return;status.textContent=explain(error);}
  finally{
   if(!destroyed){setBusy(false);if(hadFocus)(focus?.()??root).focus();}
  }
 };
 const load=async(next?:string)=>{
  const page=await client.list(next);if(destroyed)return;
  versions=next===undefined?[...page.versions]:[...versions,...page.versions];cursor=page.nextCursor;
  render(page);
 };
 const refresh=()=>run(async()=>{clearPreview();await load();status.textContent="";});
 const showPreview=(version:DocumentVersionEntry)=>run(async()=>{
  clearPreview();
  const result=await client.preview(version.id);if(destroyed)return;
  previewed={entry:version,result};
  const added=result.changes.filter(change=>change.target.kind==="block"&&change.beforeKind===null).length;
  const removed=result.changes.filter(change=>change.target.kind==="block"&&change.afterKind===null).length;
  previewText.textContent=result.outcome==="unchanged"?fill(ui.previewUnchanged,{name:version.name})
   :result.identical?fill(ui.previewIdentical,{name:version.name})
   :fill(ui.previewSummary,{name:version.name,changes:result.changes.length,added,removed,modified:result.changes.length-added-removed});
  restore.textContent=ui.restore;restore.setAttribute("aria-label",fill(ui.restoreVersion,{name:version.name}));
  restore.hidden=options.canRestore!==true||!result.restoreEnabled||result.outcome==="unchanged";
  preview.hidden=false;status.textContent="";
 },()=>preview.hidden?null:restore.hidden?preview:restore);
 restore.addEventListener("click",()=>{
  const current=previewed;if(!current)return;
  void run(async()=>{
   try{
    const result=await client.restore(current.entry.id,current.result.revision);if(destroyed)return;
    clearPreview();await load();
    status.textContent=fill(result.kind==="unchanged"?ui.restoredUnchanged:ui.restored,{name:current.entry.name});
   }catch(error){
    // A stale preview cannot be restored: drop it so the next attempt previews again.
    if(error instanceof DocumentServerError&&error.code==="stale_revision")clearPreview();
    throw error;
   }
  },()=>[...body.rows].find(row=>row.dataset["version"]===current.entry.id)?.querySelector("button"));
 });
 more.addEventListener("click",()=>{const next=cursor;if(next!==null)void run(()=>load(next),()=>more.hidden?null:more);});
 enable.addEventListener("click",()=>{void run(async()=>{await client.enableCatalog();await load();status.textContent="";},()=>options.canPublish===true?input:null);});
 form.addEventListener("submit",event=>{
  event.preventDefault();
  const name=input.value.trim();
  if(name===""){status.textContent=ui.nameRequired;input.focus();return;}
  void run(async()=>{
   const result=await client.publish(name);if(destroyed)return;
   input.value="";await load();status.textContent=fill(ui.saved_,{name:result.version.name});
  },()=>input);
 });
 status.textContent=ui.loading;
 const first=run(async()=>{await load();status.textContent="";});
 return{refresh:async()=>{await first;await refresh();},destroy(){destroyed=true;root.remove();}};
}
