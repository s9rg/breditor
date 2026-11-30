// The editing sample under `trusted-types 'none'`: the package roots only, bundled by Vite, no inline
// code and no Trusted Types policy. It types, formats, pastes and exports; it never inserts HTML.
import {openLocalEditor} from "@breditor/editor";
import {createRichInterchange} from "@breditor/interchange";

const ready=document.querySelector("#ready"),errors=[];
try{
 const editor=await openLocalEditor({
  host:document.querySelector("#editor"),
  history:"typing-v1",
  initial:{kind:"empty",documentId:"csp-strict",blockId:"body"},
  clipboardInterchange:core=>createRichInterchange(core),
  onError:error=>errors.push(String(error)),
 });
 const range=(block,start,end=start)=>({kind:"text",anchor:{block,offset:String(start),affinity:"after"},focus:{block,offset:String(end),affinity:"after"}});
 // Export the current selection through the editor's own copy path (the interchange HTML and
 // Markdown exporters), then save the HTML as a file through a blob: download. Strings only:
 // nothing is parsed into this document.
 const exportSelection=()=>{
  const data=new DataTransfer();
  const event=new ClipboardEvent("copy",{bubbles:true,cancelable:true,clipboardData:data});
  editor.surface.dispatchEvent(event);
  const written=event.clipboardData??data;
  const html=written.getData("text/html"),markdown=written.getData("text/markdown"),plain=written.getData("text/plain");
  if(!event.defaultPrevented||html==="")throw Error("The editor did not export the selection");
  const url=URL.createObjectURL(new Blob([html],{type:"text/html"})),link=document.createElement("a");
  link.href=url;link.download="breditor-export.html";link.hidden=true;
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),10_000);
  return {html,markdown,plain};
 };
 window.cspStrict={editor,errors,range,exportSelection};
 ready.textContent="Ready";
}catch(error){ready.textContent=`Failed: ${String(error)}`;throw error;}
