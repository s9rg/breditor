import {afterEach,describe,expect,it,vi} from "vitest";
import {mountRoomMembersPanel,type RoomMembers} from "../src/room_members_panel.js";

const list=(rest:RoomMembers["members"]=[]):RoomMembers=>({room:"notes",owner:"alice",
 members:[{principal:"alice",role:"owner"},...rest].sort((a,b)=>a.principal<b.principal?-1:1)});
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
const deferred=<T>()=>{let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
let host:HTMLElement;
function mount(canManage:boolean,setRole=vi.fn(async(principal:string,role:"editor"|"reader"|null)=>list(role?[{principal,role}]:[]))){
 host=document.createElement("div");document.body.append(host);
 const panel=mountRoomMembersPanel(host,{list:async()=>list([{principal:"bob",role:"editor"}]),setRole,canManage});
 return{panel,setRole};
}
const rows=()=>[...host.querySelectorAll("tbody tr")].map(row=>[row.querySelector("th")!.textContent,row.querySelector("select")?.value??row.querySelector("td")!.textContent]);
const status=()=>host.querySelector('[role="status"]')!;
afterEach(()=>{host.remove();});

describe("room members panel",()=>{
 it("renders an accessible table with a polite status region",async()=>{
  mount(true);
  expect(status().textContent).toBe("Loading members…");
  await flush();
  expect(host.querySelector("section")!.getAttribute("aria-label")).toBe("Room members");
  expect(rows()).toEqual([["alice","Owner"],["bob","editor"]]);
  expect(status().getAttribute("aria-live")).toBe("polite");
  expect(status().textContent).toBe("");
  // The owner row is read-only; others carry labelled controls.
  const owner=host.querySelector('tr[data-principal="alice"]')!;
  expect(owner.querySelector("select,button")).toBeNull();
  expect(host.querySelector("select")!.getAttribute("aria-label")).toBe("Role of bob");
  expect(host.querySelector("button")!.getAttribute("aria-label")).toBe("Remove bob");
 });
 it("is read-only for non-managers",async()=>{
  mount(false);await flush();
  expect(host.querySelector("select,button")).toBeNull();
  expect(rows()).toEqual([["alice","Owner"],["bob","Editor"]]);
  expect(host.querySelectorAll("thead th")).toHaveLength(2);
 });
 it("changes a role, re-renders, and removes with null",async()=>{
  const {setRole}=mount(true);await flush();
  const select=host.querySelector("select")!;select.focus();select.value="reader";select.dispatchEvent(new Event("change"));
  await flush();
  expect(setRole).toHaveBeenCalledWith("bob","reader");
  expect(rows()).toEqual([["alice","Owner"],["bob","reader"]]);
  expect(document.activeElement).toBe(host.querySelector("select"));
  const remove=host.querySelector("button")!;remove.focus();remove.click();await flush();
  expect(setRole).toHaveBeenLastCalledWith("bob",null);
  expect(rows()).toEqual([["alice","Owner"]]);
  expect(document.activeElement).toBe(host.querySelector("section"));
 });
 it("shows failures in the status region and restores the confirmed role",async()=>{
  const {setRole}=mount(true,vi.fn(async()=>{throw new Error("permission_denied");}));await flush();
  const select=host.querySelector("select")!;select.focus();select.value="reader";select.dispatchEvent(new Event("change"));
  await flush();
  expect(setRole).toHaveBeenCalledOnce();
  expect(status().textContent).toBe("Could not update members: permission_denied");
  expect(rows()).toEqual([["alice","Owner"],["bob","editor"]]);
  expect(document.activeElement).toBe(host.querySelector("select"));
 });
 it("leaves focus outside the panel when the user moves there during a change",async()=>{
  const pending=deferred<RoomMembers>();
  mount(true,vi.fn(()=>pending.promise));await flush();
  const outside=document.createElement("button");
  host.after(outside);
  try{
   const select=host.querySelector("select")!;
   select.focus();select.value="reader";select.dispatchEvent(new Event("change"));
   outside.focus();
   pending.resolve(list([{principal:"bob",role:"reader"}]));await flush();
   expect(rows()).toEqual([["alice","Owner"],["bob","reader"]]);
   expect(document.activeElement).toBe(outside);
  }finally{outside.remove();}
 });
 it("sends no duplicate requests while one is pending",async()=>{
  const pending=deferred<RoomMembers>();
  const {setRole}=mount(true,vi.fn(()=>pending.promise));await flush();
  host.querySelector("button")!.click();host.querySelector("button")!.click();
  const select=host.querySelector("select")!;select.value="reader";select.dispatchEvent(new Event("change"));
  expect(setRole).toHaveBeenCalledOnce();
  expect(host.querySelector("button")!.disabled).toBe(true);
  expect(host.querySelector("section")!.getAttribute("aria-busy")).toBe("true");
  pending.resolve(list());await flush();
  expect(rows()).toEqual([["alice","Owner"]]);
  expect(host.querySelector("section")!.getAttribute("aria-busy")).toBe("false");
 });
});
