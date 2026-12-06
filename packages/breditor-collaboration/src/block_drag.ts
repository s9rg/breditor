// Opt-in block drag handle for SharedDomEditor. The handle, pointer/touch/keyboard UI and planner are
// shared with the local rich editor through a small host port; this adapter only lowers each accepted
// move to one guarded `move_block` dispatch (and a selected sibling range to one guarded batch of
// `move_block` commands) through the editor queue, so retained block IDs move (never copy/delete),
// Rust validates the complete group, and one dispatch is one native Undo step. Rejected or stale
// targets publish nothing.
import {mountRichBlockDragPort,richBlockDragStyles,type RichBlockMove,type RichPresentationModel} from "@breditor/experimental-rich-content/rendering";
import type {SharedDomEditor} from "./controller.js";
import type {SharedSelectionPolicy} from "./types.js";
import {sharedPresentationModel} from "./document_presentation.js";
import type {SharedBlockDropTarget,SharedBlockMovePolicy,SharedBlockMoveRejection} from "./block_move.js";

export interface SharedBlockDragOptions {
 /** Default `sibling-v1`; `flow-v1` additionally offers grammar-legal cross-container drops. */
 policy?:SharedBlockMovePolicy;
 /** Accessible handle label; overrides the editor catalog's blockDragLabel. Announcements use `editor.uiLocale()`. */
 label?:string;
 /** Reserve Alt+Shift+ArrowUp/ArrowDown inside the editor to move the caret's block (default true). On macOS
  * this replaces the native Option+Shift+Up/Down "extend selection to paragraph" shortcut; pass false to keep
  * it. The same keys on the focused handle always work. */
 editorShortcut?:boolean;
 /** Touch and pen: how long the handle must be pressed before a drag starts, in milliseconds (default 400). */
 longPressMs?:number;
 /** Scroll the editor's scroll container while a pointer drag is near its top or bottom edge (default true). */
 autoScroll?:boolean;
 /** Called after Rust accepted one move publication. `blocks` is present only for a multi-block range,
  * `pointerType` only for a touch or pen drag. */
 onMove?:(event:{block:string;parent:string|null;before:string|null;source:"pointer"|"keyboard";blocks?:readonly string[];pointerType?:string})=>void;
 /** Called when a pointer drop or keyboard request is refused before or by native admission. When Rust
  * refused the `move_block` with a typed reason (for example `item_lead` or `cyclic`), `native` names it. */
 onReject?:(event:{block:string;reason:SharedBlockMoveRejection|"native";blocks?:readonly string[];native?:SharedBlockMoveRejection})=>void;
}
export interface SharedBlockDrag {
 readonly layer:HTMLDivElement;readonly handle:HTMLButtonElement;readonly indicator:HTMLDivElement;
 /** Block currently owning the handle, or null when hidden. */
 activeBlock():string|null;
 /** Blocks the handle would carry now: the selected sibling range when the active block is in it, else the active block. */
 activeBlocks():readonly string[];
 /** Programmatic equivalent of a drop. Returns true when Rust accepted one move. */
 move(block:string,target:SharedBlockDropTarget):boolean;
 /** Programmatic equivalent of Alt+Shift+ArrowUp/ArrowDown. */
 step(block:string,direction:-1|1):boolean;
 /** Drop a contiguous sibling range as one guarded `move_block` batch (one Undo step). */
 moveBlocks(blocks:readonly string[],target:SharedBlockDropTarget):boolean;
 /** Step a contiguous sibling range one sibling slot as one guarded batch. */
 stepBlocks(blocks:readonly string[],direction:-1|1):boolean;
 dispose():void;
}

export const sharedBlockDragStyles=richBlockDragStyles;

const NATIVE_MOVE_REASONS:ReadonlySet<string>=new Set<SharedBlockMoveRejection>(["unknown_block","cyclic","invalid_target","item_lead","grammar","empties_source"]);
/** The typed reason of a Rust `move_block` refusal (`move_block rejected (<reason>): ...`), if the error is one. */
function sharedMoveRejection(error:unknown):SharedBlockMoveRejection|undefined{
 const message=typeof error==="string"?error:error instanceof Error?error.message:"";
 const reason=/move_block rejected \(([a-z_]+)\)/.exec(message)?.[1];
 return reason!==undefined&&NATIVE_MOVE_REASONS.has(reason)?reason as SharedBlockMoveRejection:undefined;
}

export function mountSharedBlockDrag<P extends SharedSelectionPolicy>(editor:SharedDomEditor<P>,options:SharedBlockDragOptions={}):SharedBlockDrag{
 let cached:{revision:string;model:RichPresentationModel}|undefined;
 const lower=(move:RichBlockMove)=>({kind:"move_block" as const,data:{block:move.block,parent:move.parent,before:move.before}});
 return mountRichBlockDragPort({
  surface:editor.surface,anchor:editor.status,
  model(){const view=editor.view();if(cached?.revision!==view.revision){const family=(view.format==="breditor/shared-document-view"?"document-v1":"original") as P;cached={revision:view.revision,model:sharedPresentationModel<P>(view,family)};}return cached.model;},
  revision:()=>editor.view().revision,
  state:()=>editor.contextUiState(),
  closeTypingGroup(){if(editor.view().historyGrouping==="typing-v1")editor.closeTypingGroup();},
  dispatch(move,focus,revision){editor.execute({commands:[lower(move)]},focus,revision);},
  // One batch is one staged native group and one publication: every move or none, one Undo step.
  dispatchGroup(moves,focus,revision){editor.execute({commands:moves.map(lower)},focus,revision);},
  supportsGroup:()=>true,
  nativeReason:sharedMoveRejection,
  subscribe:listener=>editor.subscribeContextUi(listener),
  focus:()=>editor.focus(),
  uiLocale:()=>editor.uiLocale(),
 },options);
}
