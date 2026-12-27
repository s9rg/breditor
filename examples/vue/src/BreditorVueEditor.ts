import {defineComponent,h,onBeforeUnmount,onMounted,ref,watch,type PropType} from "vue";
import {mountLocalEditor,isLocalEditorMountAbort,type LocalEditor,type LocalEditorMount,type LocalEditorOptions,type RichView} from "@breditor/editor";
import {editorUi} from "./editor_ui.js";

type RichCommandOutcome=Parameters<NonNullable<LocalEditorOptions["onChange"]>>[1];

export type BreditorVuePhase="starting"|"ready"|"failed";
export interface BreditorVueEditorExposed {getEditor():LocalEditor|null;retry():void}

/**
 * Vue 3 adapter around `mountLocalEditor`. Written with a render function so the
 * example needs only the `vue` package (no SFC compiler plugin).
 *
 * - `documentJson` and `label` are initial, read once per component instance like an
 *   uncontrolled input's default value. Change the parent's `:key` to open another document.
 * - `readOnly` is live and goes through the mount's `update`, never a re-mount.
 * - Unmount (including Vite HMR, `v-if` and key changes) calls `destroy()`, which aborts a
 *   pending opening or disposes a live owner. A late resolution is disposed, never announced.
 * - Vue never renders children into the host element; the editor owns that subtree.
 */
export const BreditorVueEditor=defineComponent({
 name:"BreditorVueEditor",
 props:{
  documentJson:{type:String as PropType<string|null>,default:null},
  readOnly:{type:Boolean,default:false},
  label:{type:String,default:"Document"},
 },
 emits:{
  ready:(_editor:LocalEditor)=>true,
  change:(_view:RichView,_outcome:RichCommandOutcome)=>true,
  error:(_error:unknown)=>true,
 },
 setup(props,{emit,expose}){
  const host=ref<HTMLDivElement|null>(null),phase=ref<BreditorVuePhase>("starting");
  const initial=props.documentJson,label=props.label;
  // A plain variable: never put the mount or its owner in a Vue reactive proxy.
  let mount:LocalEditorMount|null=null;
  const start=():void=>{
   const element=host.value;
   if(element===null||(mount!==null&&mount.phase!=="failed"))return;
   mount?.destroy();phase.value="starting";
   const current=mountLocalEditor(element,{...editorUi,label,readOnly:props.readOnly,
    initial:initial!==null?{kind:"document",documentJson:initial}:{kind:"empty"},
    // The mount drops callbacks before readiness and after destroy().
    onChange:(view,outcome)=>emit("change",view,outcome),
    onError:error=>emit("error",error)});
   mount=current;
   current.ready.then(editor=>{
    if(mount!==current)return;
    phase.value="ready";emit("ready",editor);
   },(error:unknown)=>{
    // A chain derived from ready must handle rejection; unmount (destroy) is cancellation, not an error.
    if(isLocalEditorMountAbort(error)||mount!==current)return;
    phase.value="failed";emit("error",error);
   });
  };
  onMounted(start);
  onBeforeUnmount(()=>{const current=mount;mount=null;current?.destroy();});
  // Live in every phase: a pending mount applies the newest value when it becomes ready.
  watch(()=>props.readOnly,value=>{
   try{mount?.update({readOnly:value});}catch(error){emit("error",error);}
  });
  const retry=():void=>{if(phase.value==="failed")start();};
  expose({getEditor:()=>mount?.editor??null,retry} satisfies BreditorVueEditorExposed);
  return ()=>h("div",{class:"breditor-vue-editor","data-breditor-phase":phase.value,"aria-busy":phase.value==="starting"?"true":undefined},[
   h("div",{ref:host}),
   phase.value==="failed"?h("p",{role:"alert"},["The editor could not start. ",h("button",{type:"button",onClick:retry},"Retry")]):null,
  ]);
 },
});
