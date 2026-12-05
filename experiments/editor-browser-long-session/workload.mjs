import assert from "node:assert/strict";
import {createHash} from "node:crypto";

export const sentence="Long session typing keeps the editor busy. ";
export const paste="Pasted paragraph content for the long session memory run. ".repeat(16);
export const textLeafLimitBytes=1024*1024; // UTF-8 bytes in one text leaf in docs/SUPPORTED_LIMITS.md.
const defaultLargeParagraphBytes=textLeafLimitBytes-8*1024;
const seed="Large paragraph baseline for the installed local editor. ";
export const foregroundOperations=["typing","paste","pasteUndo","typingUndo"];

export function selectLongSessionWorkload(name="standard",paragraphBytes){
 if(name==="standard"){
  assert.equal(paragraphBytes,undefined,"--paragraph-bytes requires --workload large-paragraph");
  return {name,paragraphCount:64,initialText:"Surrounding content for the long session. ".repeat(4)};
 }
 assert.equal(name,"large-paragraph","--workload must be standard or large-paragraph");
 const bytes=paragraphBytes===undefined?defaultLargeParagraphBytes:Number(paragraphBytes);
 const maximum=textLeafLimitBytes-paste.length;
 assert.ok((typeof paragraphBytes!=="string"||/^\d+$/.test(paragraphBytes))
  &&Number.isSafeInteger(bytes)&&bytes>=sentence.length&&bytes<=maximum,
 `--paragraph-bytes must be a whole number from ${sentence.length} to ${maximum} so the pasted leaf fits the 1 MiB limit`);
 return {name,paragraphCount:1,initialText:seed.repeat(Math.ceil(bytes/seed.length)).slice(0,bytes),
  largeParagraph:{initialTextBytes:bytes,textLeafLimitBytes,selectedPrefixBytes:sentence.length}};
}

export function largeParagraphTypedPrefix(cycle){
 return "ABCD"[cycle%4]+sentence.slice(1);
}

function largeParagraphPrefixAfter(workload,completed){
 if(completed===0)return workload.initialText.slice(0,sentence.length);
 // Every fourth replacement is undone, leaving the preceding prefix in place.
 return largeParagraphTypedPrefix(completed-1-Number(completed%4===0));
}

export function largeParagraphTextAfter(workload,completed){
 return largeParagraphPrefixAfter(workload,completed)+workload.initialText.slice(sentence.length);
}

/** Exact native text at each operation of a zero-based large-paragraph cycle. */
export function largeParagraphCycle(workload,cycle){
 const tail=workload.initialText.slice(sentence.length),prefix=largeParagraphTypedPrefix(cycle);
 const beforeTyping=largeParagraphTextAfter(workload,cycle);
 const typing=prefix+tail;
 return {beforeTyping,typing,paste:prefix+paste+tail,pasteUndo:typing,
  ...(cycle%4===3?{typingUndo:beforeTyping}:{})};
}

export function expectedLargeParagraphObservation(text){
 const bytes=Buffer.byteLength(text);
 return {paragraphBytes:bytes,textLeafBytes:bytes,sha256:createHash("sha256").update(text).digest("hex")};
}
