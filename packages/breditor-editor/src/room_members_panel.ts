/**
 * @internal Framework-neutral room members panel for the document server's
 * `GET/PUT /documents/v1/rooms/{room}/members` endpoints. The host supplies the fetchers (nothing is
 * fetched here) and decides `canManage` (the room owner). Not exported from a public route yet.
 */
export type RoomMemberRole="owner"|"editor"|"reader";
export interface RoomMember{readonly principal:string;readonly role:RoomMemberRole;}
export interface RoomMembers{readonly room:string;readonly owner:string;readonly members:readonly RoomMember[];}
export interface RoomMembersPanelStrings{
 label:string;principal:string;role:string;actions:string;
 owner:string;editor:string;reader:string;
 roleOf:string;remove:string;removeMember:string;
 loading:string;failed:string;
}
export const roomMembersPanelStringsEn:RoomMembersPanelStrings={
 label:"Room members",principal:"Member",role:"Role",actions:"Actions",
 owner:"Owner",editor:"Editor",reader:"Reader",
 roleOf:"Role of {principal}",remove:"Remove",removeMember:"Remove {principal}",
 loading:"Loading members…",failed:"Could not update members: {error}",
};
export interface RoomMembersPanelOptions{
 list():Promise<RoomMembers>;
 setRole(principal:string,role:"editor"|"reader"|null):Promise<RoomMembers>;
 canManage:boolean;
 ui?:Partial<RoomMembersPanelStrings>;
}
export interface RoomMembersPanel{
 /** Re-read the member list; resolves when rendered (errors go to the status region). */
 refresh():Promise<void>;
 destroy():void;
}

const fill=(text:string,principal:string)=>text.replace("{principal}",principal);
const message=(error:unknown)=>error instanceof Error?error.message:String(error);

export function mountRoomMembersPanel(host:HTMLElement,options:RoomMembersPanelOptions):RoomMembersPanel{
 const ui={...roomMembersPanelStringsEn,...options.ui};
 const doc=host.ownerDocument;
 const root=doc.createElement("section");root.className="breditor-room-members";root.setAttribute("aria-label",ui.label);
 root.tabIndex=-1;
 const table=doc.createElement("table");
 const caption=doc.createElement("caption");caption.textContent=ui.label;table.append(caption);
 const head=doc.createElement("thead"),headRow=doc.createElement("tr");
 for(const text of options.canManage?[ui.principal,ui.role,ui.actions]:[ui.principal,ui.role]){
  const th=doc.createElement("th");th.scope="col";th.textContent=text;headRow.append(th);
 }
 head.append(headRow);
 const body=doc.createElement("tbody");table.append(head,body);
 const status=doc.createElement("p");status.setAttribute("role","status");status.setAttribute("aria-live","polite");
 root.append(table,status);host.append(root);
 let pending=false,destroyed=false,last:RoomMembers|undefined;
 let stopTrackingFocus:(()=>void)|undefined;
 const roleName=(role:RoomMemberRole)=>ui[role];
 const actionableRows=()=>Array.from(body.rows).filter(row=>row.querySelector("button,select"));
 const setBusy=(busy:boolean)=>{pending=busy;root.setAttribute("aria-busy",String(busy));
  for(const control of root.querySelectorAll<HTMLButtonElement|HTMLSelectElement>("button,select"))control.disabled=busy;};
 const render=(members:RoomMembers)=>{
  body.replaceChildren();
  for(const member of members.members){
   const row=doc.createElement("tr");row.dataset["principal"]=member.principal;
   const name=doc.createElement("th");name.scope="row";name.textContent=member.principal;
   const role=doc.createElement("td");
   const manageable=options.canManage&&member.role!=="owner";
   if(manageable){
    const select=doc.createElement("select");select.setAttribute("aria-label",fill(ui.roleOf,member.principal));
    for(const value of ["editor","reader"] as const){
     const option=doc.createElement("option");option.value=value;option.textContent=roleName(value);option.selected=value===member.role;select.append(option);
    }
    select.addEventListener("change",()=>{void change(member.principal,select.value as "editor"|"reader");});
    role.append(select);
   }else role.textContent=roleName(member.role);
   row.append(name,role);
   if(options.canManage){
    const actions=doc.createElement("td");
    if(manageable){
     const remove=doc.createElement("button");remove.type="button";remove.textContent=ui.remove;
     remove.setAttribute("aria-label",fill(ui.removeMember,member.principal));
     remove.addEventListener("click",()=>{void change(member.principal,null);});
     actions.append(remove);
    }
    row.append(actions);
   }
   body.append(row);
  }
 };
 const run=async(work:()=>Promise<RoomMembers>)=>{
  if(pending||destroyed)return;
  const active=doc.activeElement;
  const previousRow=active?.matches("select,button")?active.closest<HTMLTableRowElement>("tr"):null;
  const previousIndex=previousRow?actionableRows().indexOf(previousRow):-1;
  const previousPrincipal=previousRow?.dataset["principal"];
  const control=active?.matches("select")?"select":"button";
  let restoreFocus=previousIndex>=0;
  if(restoreFocus){
   // Disabling the active control can move focus to the document body without a focus event.
   // Track actual focus or pointer movement out of the panel while the request is pending.
   const leave=(event:Event)=>{if(!event.composedPath().includes(root))restoreFocus=false;};
   doc.addEventListener("focusin",leave);
   doc.addEventListener("pointerdown",leave);
   stopTrackingFocus=()=>{
    doc.removeEventListener("focusin",leave);
    doc.removeEventListener("pointerdown",leave);
   };
  }
  setBusy(true);
  try{const members=await work();if(destroyed)return;last=members;render(members);status.textContent="";}
  // A refused change re-renders the last confirmed list, so no control shows an unsaved role.
  catch(error){if(destroyed)return;if(last)render(last);status.textContent=ui.failed.replace("{error}",message(error));}
  finally{
   stopTrackingFocus?.();
   stopTrackingFocus=undefined;
   if(!destroyed){
    setBusy(false);
    if(restoreFocus){
     const rows=actionableRows();
     const row=rows.find(value=>value.dataset["principal"]===previousPrincipal)
      ?? rows[Math.min(previousIndex,rows.length-1)];
     (row?.querySelector<HTMLElement>(control)??root).focus();
    }
   }
  }
 };
 const change=(principal:string,role:"editor"|"reader"|null)=>run(()=>options.setRole(principal,role));
 const refresh=()=>run(()=>options.list());
 status.textContent=ui.loading;
 void refresh();
 return{refresh,destroy(){destroyed=true;stopTrackingFocus?.();root.remove();}};
}
