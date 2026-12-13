/**
 * Gap cursor input routing (docs/RICH_GAP_CURSOR.md), shared by the local and collaborative controllers. These
 * functions only choose commands; Rust validates the gap and performs every edit.
 *
 * - Arrow and paging keys on a selected atom or at a gap move through gap stops (`navigateFlowWithGaps`).
 * - At a gap, Enter (with or without Shift) creates an empty paragraph; a printable key creates a paragraph holding it
 *   (one Undo step); Backspace selects the atom before and Delete the atom after; nothing is ever deleted.
 * - An IME, dictation or dead key at a gap is left to the browser: it composes in a provisional input at the gap
 *   (selection.ts) and only the committed text reaches Rust, so a cancelled composition changes nothing.
 */
import {isRightToLeft} from "./atom_arrow_navigation.js";
import {selectedFlowAtom} from "./flow_controls.js";
import {isGapSelection} from "./gap_cursor.js";
import type {RichPresentationModel} from "./model.js";
import type {RichCommand} from "./commands.js";
import type {RichSelection} from "./core.js";

/** A gap intent; the controller maps it to its own command surface. */
export type RichGapIntent=
 |{readonly kind:"navigate";readonly movement:"before"|"after"}
 |{readonly kind:"select";readonly movement:"before"|"after"}
 |{readonly kind:"insert";readonly text:string};
/** What a key does. `keepDefault` is reserved for keys the browser must still see; every current plan cancels it. */
export interface RichGapKeyPlan {readonly intent:RichGapIntent;readonly keepDefault:boolean}
type Key=Pick<KeyboardEvent,"key"|"shiftKey"|"altKey"|"ctrlKey"|"metaKey"|"keyCode">;

const arrows=["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"];
const pageArrows=new Map([["Home","ArrowUp"],["PageUp","ArrowUp"],["End","ArrowDown"],["PageDown","ArrowDown"]]);
/** Whether the selection is a gap. */
export const atGap=(model:RichPresentationModel):boolean=>isGapSelection(model.view.selection);

/** The gap plan for a key, or null when the key is not a gap key here. */
export function gapKeyPlan(surface:HTMLElement,model:RichPresentationModel,event:Key):RichGapKeyPlan|null {
 const mod=event.ctrlKey||event.metaKey,gap=atGap(model);
 if(!gap&&!selectedFlowAtom(model))return null;
 const arrow=pageArrows.get(event.key)??event.key;
 if(!mod&&!event.altKey&&!event.shiftKey&&arrows.includes(arrow)){
  const vertical=arrow==="ArrowUp"||arrow==="ArrowDown";
  const forward=vertical?arrow==="ArrowDown":(arrow==="ArrowRight")!==isRightToLeft(surface);
  return {intent:{kind:"navigate",movement:forward?"after":"before"},keepDefault:false};
 }
 if(!gap||mod)return null;
 if(event.key==="Enter"&&!event.altKey)return {intent:{kind:"insert",text:""},keepDefault:false};
 if(event.key==="Backspace"||event.key==="Delete")return {intent:{kind:"select",movement:event.key==="Backspace"?"before":"after"},keepDefault:false};
 // keyCode 229: the IME owns this key (Chromium/WebKit); "Process"/"Dead"/"Unidentified" are the same in Firefox.
 if(event.keyCode===229||event.key==="Process"||event.key==="Dead"||event.key==="Unidentified")return null;
 if(!event.altKey&&[...event.key].length===1)return {intent:{kind:"insert",text:event.key},keepDefault:false};
 return null;
}

/**
 * The gap intent for a `beforeinput` that still reaches a gap (soft keyboards, the emoji panel), or null. Paste is
 * not routed here. A line break inside typed text (which Rust refuses at a gap) becomes a space, so nothing is lost.
 */
export function gapInputIntent(model:RichPresentationModel,inputType:string,data:string|null):RichGapIntent|null {
 if(!atGap(model))return null;
 if(inputType==="insertParagraph"||inputType==="insertLineBreak")return {kind:"insert",text:""};
 if((inputType==="insertText"||inputType==="insertReplacementText")&&data)return {kind:"insert",text:data.replace(/\r\n|\r|\n/g," ")};
 if(inputType.startsWith("delete"))return {kind:"select",movement:inputType.includes("Forward")?"after":"before"};
 return null;
}

/**
 * Plain text pasted or dropped at a gap: one fresh plain paragraph per line at the gap (one `insertBlocks`, so one
 * Undo step), then the caret at the end of the last line.
 */
export function gapPlainTextBlocks(gap:Extract<RichSelection,{kind:"gap"}>,plain:string,allocate:()=>string):{insert:RichCommand;caret:RichCommand} {
 const blocks=plain.split(/\r\n|\n|\r/u).map(text=>({kind:"paragraph" as const,block:allocate(),text,formatsJson:"[]"}));
 const last=blocks[blocks.length-1]!,point={block:last.block,offset:String(last.text.length),affinity:"after" as const};
 return {insert:{kind:"insertBlocks",data:{position:{parent:gap.parent,before:gap.before},blocks}},caret:{kind:"setSelection",selection:{kind:"text",anchor:point,focus:point}}};
}
