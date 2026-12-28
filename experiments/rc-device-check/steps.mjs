// Release-candidate device check: the seed document, the steps, the device profiles and the
// automatic checks. Pure data and functions, shared by the browser page (experiments/rc-device-check/
// main.mjs), the local server (scripts/rc-device-check.mjs) and the record script
// (scripts/record-rc-device-check.mjs), so a recorded result is re-checked by the same code.
//
// An automatic check only reads the editor's own state (the Rust document JSON, the Rust selection and
// the Undo/Redo depths) after the step. It is a hint for the tester and for triage. The tester's
// Pass/Fail is the result; the record flags a step where the two disagree.

export const resultFormat="breditor/rc-device-check-result";
export const resultFormatVersion=1;
export const recordFormat="breditor/rc-device-check-record";
export const recordFormatVersion=1;
export const outcomes=Object.freeze(["pass","fail","note","skip"]);

/** Seed paragraphs, in order. Each step remounts the editor with this document unless it continues. */
export const seedBlocks=Object.freeze([
 {id:"intro",kind:"paragraph",text:"Tap in the middle of this sentence to place the caret."},
 {id:"select",kind:"paragraph",text:"Long-press the word handles to select it, then drag the handles."},
 {id:"type",kind:"paragraph",text:"Type here:"},
 {id:"img",kind:"image",caption:"Sample chart"},
 {id:"rule",kind:"rule"},
 {id:"paste",kind:"paragraph",text:"Paste after this:"},
 {id:"toolbar",kind:"paragraph",text:"Make this word bold with the toolbar."},
 {id:"move",kind:"paragraph",text:"Move me below the next paragraph."},
 {id:"anchor",kind:"paragraph",text:"Anchor paragraph."},
 ...Array.from({length:14},(_,index)=>({id:`filler-${index+1}`,kind:"paragraph",
  text:`Filler line ${index+1}. Scroll past these lines; they make the page taller than the screen.`})),
 {id:"bottom",kind:"paragraph",text:"Last line. Tap at the end of this line."},
]);

export const pasteSource="Pasted sentence with bold text.";
export const seedText=Object.freeze(Object.fromEntries(seedBlocks.filter(block=>block.kind==="paragraph").map(block=>[block.id,block.text])));

/** How the "image" and "gap" steps enter text on each profile (docs/V1_RELEASE_PLAN.md, owner decision 2026-12-12). */
export const inputMethods=Object.freeze({
 ios:"the on-screen keyboard",
 android:"the on-screen keyboard",
 macos:"macOS dictation (press the dictation key or Fn twice, say the word, then stop dictation)",
 windows:"a Windows IME (Microsoft Japanese or Microsoft Pinyin): compose the word, convert it and commit it",
});

// ---------------------------------------------------------------------------------------------
// Reading the editor state.

/** Root children as {id, type, text}; text joins a paragraph's text runs (hard breaks become "\n"). */
export function blocksOf(document){
 const children=document?.root?.children;
 if(!Array.isArray(children))return [];
 return children.map(node=>({
  id:node?.properties?.["breditor/block-id"]??null,
  type:typeof node?.type==="string"?node.type.replace(/^breditor\//u,""):"unknown",
  text:textOf(node),
  formats:Array.isArray(node?.children)?node.children.filter(child=>child?.kind==="text").map(child=>({text:child.text??"",formats:child.formats??[]})):[],
 }));
}
function textOf(node){
 if(!Array.isArray(node?.children))return "";
 return node.children.map(child=>child?.kind==="text"?child.text??"":child?.kind==="element"&&child.type!=="breditor/paragraph"?"":textOf(child)).join("");
}
const textIn=(state,id)=>blocksOf(state.document).find(block=>block.id===id)?.text;
const ids=state=>blocksOf(state.document).map(block=>block.id);
const index=(state,id)=>ids(state).indexOf(id);
const caret=selection=>selection?.kind==="text"&&selection.anchor?.block===selection.focus?.block&&selection.anchor?.offset===selection.focus?.offset;
const count=(text,needle)=>text.split(needle).length-1;
/** Adjacent repeated word runs ("hello world hello world"), the usual sign of a doubled insertion. */
export function repeatedRun(text){
 const words=text.toLowerCase().split(/\s+/u).filter(Boolean);
 for(let size=1;size<=Math.floor(words.length/2);size++){
  for(let start=0;start+2*size<=words.length;start++){
   const a=words.slice(start,start+size).join(" "),b=words.slice(start+size,start+2*size).join(" ");
   if(a===b&&a.length>=(size===1?4:3))return a;
  }
 }
 return null;
}
/** The text the tester added to a seed paragraph, or null when the paragraph lost its seed prefix. */
function added(state,id){
 const text=textIn(state,id);
 if(typeof text!=="string"||!text.startsWith(seedText[id]))return null;
 return text.slice(seedText[id].length);
}
const ok=detail=>({ok:true,detail});
const no=detail=>({ok:false,detail});
/** The paragraph that replaced or was inserted at a place, between `before` and `after` block ids. */
function insertedBetween(state,before,after){
 const list=blocksOf(state.document),from=list.findIndex(block=>block.id===before),to=list.findIndex(block=>block.id===after);
 if(from<0||to<0||to<=from)return null;
 return list.slice(from+1,to);
}

// ---------------------------------------------------------------------------------------------
// Steps. `profiles` lists where a step runs; `expected` is what the tester must see; `check` reads
// the state after the step. `continues` keeps the previous step's editor instead of a fresh seed.

const phone=["ios","android"];
export const steps=Object.freeze([
 {id:"tap-caret",title:"Tap to place the caret",profiles:phone,
  instructions:"Tap once in the middle of the word \"middle\" in the first paragraph.",
  expected:"A blinking caret appears where you tapped, inside that word. The on-screen keyboard opens. Nothing is selected or changed.",
  check(state){
   if(!caret(state.selection))return no("The editor has no collapsed caret.");
   if(state.selection.focus.block!=="intro")return no(`The caret is in block ${state.selection.focus.block}, not the first paragraph.`);
   if(textIn(state,"intro")!==seedText.intro)return no("The first paragraph changed.");
   return ok(`Caret at offset ${state.selection.focus.offset} of the first paragraph.`);
  }},
 {id:"long-press-handles",title:"Long-press and drag the selection handles",profiles:phone,
  instructions:"Long-press the word \"handles\" in the second paragraph. When the selection handles appear, drag the end handle down into the \"Type here:\" paragraph.",
  expected:"Long-press selects the word and shows two handles (and the system Copy/Paste menu). Dragging a handle extends the highlighted range across both paragraphs. The text does not change.",
  check(state){
   const s=state.selection;
   if(s?.kind!=="text"||caret(s))return no("The editor has no text range.");
   if(s.anchor.block===s.focus.block)return no(`The range stays inside block ${s.focus.block}.`);
   if(textIn(state,"select")!==seedText.select)return no("The second paragraph changed.");
   return ok(`Range from ${s.anchor.block}:${s.anchor.offset} to ${s.focus.block}:${s.focus.offset}.`);
  }},
 {id:"typing-autocorrect",title:"Type with autocorrect and predictive text",profiles:phone,
  instructions:"Tap after \"Type here:\". Type \" I like teh new editr \" (with the misspellings) and let autocorrect fix both words when you press space. Then tap one suggestion in the predictive bar above the keyboard.",
  expected:"\"teh\" becomes \"the\" and \"editr\" becomes \"editor\" once each. The tapped suggestion is inserted once. No letters are doubled or lost, and the caret stays at the end.",
  check(state){
   const text=added(state,"type");
   if(text===null)return no("The \"Type here:\" paragraph lost its start.");
   if(/\bteh\b|\beditr\b/iu.test(text))return no(`Autocorrect did not reach the document: "${text}".`);
   if(!/\bthe\b/iu.test(text)||!/\beditor\b/iu.test(text))return no(`Expected "the" and "editor": "${text}".`);
   const repeat=repeatedRun(text);
   if(repeat)return no(`Repeated words "${repeat}" in "${text}".`);
   return ok(`Typed "${text}".`);
  }},
 {id:"dictation",title:"Dictate a sentence",profiles:[...phone,"macos"],
  instructions:"Tap after \"Type here:\" (or click there on a Mac). Start dictation (the microphone key on a phone keyboard; the dictation key or Fn twice on a Mac). Say \"testing dictation in the editor\", wait for the words to appear, then stop dictation.",
  expected:"The dictated words appear once, at the caret, while you speak or right after. Stopping dictation does not duplicate, drop or move them.",
  check(state){
   const text=added(state,"type");
   if(text===null)return no("The \"Type here:\" paragraph lost its start.");
   if(!/dictation/iu.test(text))return no(`The word "dictation" is missing: "${text}".`);
   if(count(text.toLowerCase(),"dictation")!==1)return no(`"dictation" appears ${count(text.toLowerCase(),"dictation")} times.`);
   const repeat=repeatedRun(text);
   if(repeat)return no(`Repeated words "${repeat}".`);
   return ok(`Dictated "${text}".`);
  }},
 {id:"ime-japanese",title:"Japanese IME composition",profiles:[...phone,"windows"],
  instructions:"Switch to a Japanese keyboard (romaji or kana). Tap after \"Type here:\", type \"nihongo\" (にほんご), convert it to 日本語 and commit it.",
  expected:"While composing, the reading is underlined in place. After commit, \"日本語\" appears once, with no leftover kana or Latin letters, and the caret follows it.",
  check(state){
   const text=added(state,"type");
   if(text===null)return no("The \"Type here:\" paragraph lost its start.");
   if(count(text,"日本語")!==1)return no(`Expected "日本語" once: "${text}".`);
   if(/nihongo|にほんご/iu.test(text))return no(`Uncommitted reading left behind: "${text}".`);
   return ok(`Committed "${text}".`);
  }},
 {id:"ime-chinese",title:"Chinese IME composition",profiles:[...phone,"windows"],
  instructions:"Switch to a Chinese Pinyin keyboard. Tap after \"Type here:\", type \"zhongwen\", pick 中文 and commit it.",
  expected:"The Pinyin is shown as composition while you type. After you pick the candidate, \"中文\" appears once, with no leftover Pinyin letters.",
  check(state){
   const text=added(state,"type");
   if(text===null)return no("The \"Type here:\" paragraph lost its start.");
   if(count(text,"中文")!==1)return no(`Expected "中文" once: "${text}".`);
   if(/zhong|wen/iu.test(text))return no(`Leftover Pinyin: "${text}".`);
   return ok(`Committed "${text}".`);
  }},
 {id:"ime-korean",title:"Korean IME composition",profiles:[...phone,"windows"],
  instructions:"Switch to a Korean keyboard. Tap after \"Type here:\" and type 한국어 (ㅎㅏㄴㄱㅜㄱㅇㅓ), then a space.",
  expected:"Each syllable composes in place. \"한국어\" appears once, with no separated or doubled jamo.",
  check(state){
   const text=added(state,"type");
   if(text===null)return no("The \"Type here:\" paragraph lost its start.");
   if(count(text,"한국어")!==1)return no(`Expected "한국어" once: "${text}".`);
   if(/[ㄱ-ㆎ]/u.test(text))return no(`Separate jamo left behind: "${text}".`);
   return ok(`Committed "${text}".`);
  }},
 {id:"image-replace",title:"OS input replaces a selected image",profiles:[...phone,"macos","windows"],releaseChecklist:true,
  helper:"select-image",
  instructions:"Tap (or click) the sample chart image so it shows a selection outline. If that does not select it, use \"Select the image for me\". Then enter the word \"photo\" with {input}.",
  expected:"The image is replaced by one paragraph that contains the entered text, at the image's place. The horizontal line below it stays. The text appears once.",
  check(state){
   if(index(state,"img")>=0)return no("The image is still in the document.");
   if(index(state,"rule")<0)return no("The horizontal line was removed.");
   const between=insertedBetween(state,"type","rule");
   if(!between||between.length!==1||between[0].type!=="paragraph")return no("Expected exactly one paragraph where the image was.");
   if(!between[0].text.trim())return no("The new paragraph is empty.");
   const repeat=repeatedRun(between[0].text);
   if(repeat)return no(`Repeated words "${repeat}".`);
   return ok(`Image replaced by "${between[0].text}".`);
  }},
 {id:"image-undo",title:"One Undo restores the image",profiles:[...phone,"macos","windows"],releaseChecklist:true,continues:"image-replace",
  instructions:"Without reloading, tap Undo in the editor toolbar once.",
  expected:"One Undo brings the image back exactly, and the entered text disappears. Redo is available.",
  check(state){
   if(index(state,"img")<0)return no("The image did not come back.");
   const between=insertedBetween(state,"type","rule");
   if(!between||between.length!==1||between[0].id!=="img")return no("Something other than the image is between \"Type here:\" and the line.");
   if(!(state.redoDepth>0))return no("Redo is not available, so the replacement was not undone as one step.");
   return ok(`Image restored; Undo depth ${state.undoDepth}, Redo depth ${state.redoDepth}.`);
  }},
 {id:"gap-typing",title:"OS input at a gap between two blocks",profiles:[...phone,"macos","windows"],releaseChecklist:true,
  helper:"place-gap",
  instructions:"Tap (or click) in the space just below the image and above the horizontal line until a horizontal blinking bar shows there. If you cannot place it, use \"Place the gap cursor for me\". Then enter the word \"between\" with {input}.",
  expected:"A new paragraph with the entered text appears between the image and the line. The image and the line both stay. The text appears once.",
  check(state){
   if(index(state,"img")<0||index(state,"rule")<0)return no("The image or the line was removed.");
   const between=insertedBetween(state,"img","rule");
   if(!between||between.length!==1||between[0].type!=="paragraph")return no("Expected exactly one new paragraph between the image and the line.");
   if(!between[0].text.trim())return no("The new paragraph is empty.");
   const repeat=repeatedRun(between[0].text);
   if(repeat)return no(`Repeated words "${repeat}".`);
   return ok(`Inserted "${between[0].text}" at the gap.`);
  }},
 {id:"paste",title:"Paste",profiles:[...phone,"macos"],
  instructions:"Select the grey sample sentence above the editor and copy it (long-press, then Copy; or Command+C). Then place the caret after \"Paste after this:\" and paste (long-press, then Paste; or Command+V).",
  expected:"The sentence appears once after \"Paste after this:\". Bold text may stay bold. Nothing else in the document changes.",
  check(state){
   const all=blocksOf(state.document).map(block=>block.text).join("\n");
   const n=count(all,"Pasted sentence with");
   if(n!==1)return no(`The pasted sentence appears ${n} times.`);
   if(index(state,"paste")<0)return no("The \"Paste after this:\" paragraph is missing.");
   return ok("The sentence was pasted once.");
  }},
 {id:"toolbar-bold",title:"Use the toolbar",profiles:[...phone,"macos"],
  instructions:"Select the word \"bold\" in \"Make this word bold with the toolbar.\" (double-tap or long-press it), then tap the Bold button in the editor toolbar.",
  expected:"The toolbar can be reached while the word is selected (scroll it into view if the keyboard covers it). The word becomes bold, the selection stays, and the text does not change.",
  check(state){
   const block=blocksOf(state.document).find(item=>item.id==="toolbar");
   if(!block)return no("The toolbar paragraph is missing.");
   if(block.text!==seedText.toolbar)return no(`The text changed: "${block.text}".`);
   // The standard Bold control applies the breditor/strong inline format.
   const bold=block.formats.filter(run=>run.formats.some(format=>format?.type==="breditor/strong"));
   if(!bold.length)return no("No bold text in the paragraph.");
   return ok(`Bold: ${bold.map(run=>`"${run.text}"`).join(", ")}.`);
  }},
 {id:"undo-redo",title:"Undo and Redo",profiles:[...phone,"macos","windows"],
  instructions:"Tap after \"Type here:\" and type \" one two\". Tap Undo in the toolbar until only \"Type here:\" remains. Then tap Redo once, and Undo once more.",
  expected:"Each Undo removes the last typed part; Redo puts it back. At the end the paragraph reads \"Type here:\" again and Redo is available.",
  check(state){
   if(textIn(state,"type")!==seedText.type)return no(`The paragraph reads "${textIn(state,"type")}".`);
   if(!(state.redoDepth>0))return no("Redo is not available.");
   return ok(`Back to the seed; Redo depth ${state.redoDepth}.`);
  }},
 {id:"block-drag",title:"Long-press block drag",profiles:phone,releaseChecklist:true,
  instructions:"Tap in \"Move me below the next paragraph.\" so its drag handle shows at the block's side. Long-press the handle until the block lifts, then drag it below \"Anchor paragraph.\" and release.",
  expected:"The handle can be long-pressed without opening the text menu. A drop indicator follows your finger. After release, \"Move me...\" is below \"Anchor paragraph.\" and the page did not scroll away.",
  check(state){
   const move=index(state,"move"),anchor=index(state,"anchor");
   if(move<0||anchor<0)return no("A paragraph is missing.");
   if(move<anchor)return no("\"Move me\" is still above \"Anchor paragraph.\".");
   if(textIn(state,"move")!==seedText.move)return no("The moved paragraph's text changed.");
   return ok(`"Move me" is now block ${move+1}, after the anchor.`);
  }},
 {id:"block-drag-undo",title:"One Undo reverses the block move",profiles:phone,releaseChecklist:true,continues:"block-drag",
  instructions:"Without reloading, tap Undo in the editor toolbar once.",
  expected:"One Undo puts \"Move me...\" back above \"Anchor paragraph.\".",
  check(state){
   const move=index(state,"move"),anchor=index(state,"anchor");
   if(move<0||anchor<0||move>anchor)return no("\"Move me\" is not back above the anchor.");
   if(!(state.redoDepth>0))return no("Redo is not available.");
   return ok("Order restored with one Undo.");
  }},
 {id:"zoom-scroll",title:"Pinch zoom and scroll",profiles:phone,
  instructions:"Pinch to zoom in on the editor, scroll down through the filler lines and back up, then pinch back out. Finally tap at the end of \"Last line.\" at the bottom.",
  expected:"Zooming and scrolling are smooth and do not move the caret, select text or change the document. The final tap places the caret at the end of the last line.",
  check(state){
   if(!caret(state.selection)||state.selection.focus.block!=="bottom")return no("The caret is not in the last line.");
   const changed=blocksOf(state.document).filter(block=>seedText[block.id]!==undefined&&block.text!==seedText[block.id]);
   if(changed.length)return no(`Text changed in ${changed.map(block=>block.id).join(", ")}.`);
   return ok("Caret in the last line; nothing changed.");
  }},
 {id:"keyboard-cover",title:"The keyboard does not cover the caret",profiles:phone,
  instructions:"Scroll to the bottom. Tap at the end of \"Last line.\" and type \" visible\".",
  expected:"When the keyboard opens, the page scrolls so the line you type in stays visible above the keyboard. You can see every letter as you type.",
  check(state){
   const text=added(state,"bottom");
   if(text===null||!/visible/iu.test(text))return no("\"visible\" was not typed in the last line.");
   if(state.caretInView===false)return no("The caret was outside the visible area after the last input.");
   if(state.caretInView!==true)return no("No caret position was measured during typing.");
   return ok("The caret stayed in the visible viewport while typing.");
  }},
]);
export const stepIds=Object.freeze(steps.map(step=>step.id));
export const stepById=id=>steps.find(step=>step.id===id);

export const profiles=Object.freeze({
 ios:{title:"iPhone or iPad: Safari with touch",minutes:20},
 android:{title:"Android phone: Chrome with touch",minutes:20},
 macos:{title:"Mac: dictation (Safari or Chrome)",minutes:8},
 windows:{title:"Windows: IME (Edge or Chrome)",minutes:10},
});
export const profileSteps=profile=>steps.filter(step=>step.profiles.includes(profile));

/** Instructions with the profile's input method filled in. */
export function instructionsFor(step,profile){
 return step.instructions.replaceAll("{input}",inputMethods[profile]??"the keyboard");
}

/** Guess the profile from the browser's user agent; the tester can change it. */
export function guessProfile(userAgent,maxTouchPoints=0){
 if(/iPhone|iPad|iPod/u.test(userAgent)||(/Macintosh/u.test(userAgent)&&maxTouchPoints>1))return "ios";
 if(/Android/u.test(userAgent))return "android";
 if(/Windows/u.test(userAgent))return "windows";
 if(/Macintosh/u.test(userAgent))return "macos";
 return "ios";
}

/** Re-run a step's automatic check on a recorded state. Unknown steps and broken states return null. */
export function runCheck(stepId,state){
 const step=stepById(stepId);
 if(!step||!state||typeof state!=="object")return null;
 try{return step.check(state);}
 catch(error){return no(`Check failed: ${error.message}`);}
}

// ---------------------------------------------------------------------------------------------
// The release checklist items in docs/V1_RELEASE_PLAN.md ("Known risks and manual checks").

// Owner decision 2026-12-23: the Windows IME item is waived for V1. A Windows result that passes or
// fails is still recorded as such; without one the item is "waived" with this reason.
export const windowsImeWaiver="Owner decision 2026-12-23: waived for V1. V1 relies on the automated composition-event tests in Chromium, Firefox and WebKit; Windows IME composition on real hardware is unverified.";

/** The macOS dictation item's standing owner waiver (2026-12-27); like Windows, a real result still counts. */
export const macosDictationWaiver="Owner decision 2026-12-27: waived for V1. V1 relies on the automated insertText and insertReplacementText tests in Chromium, Firefox and WebKit; macOS dictation on real hardware is unverified.";

export const releaseChecklist=Object.freeze([
 {id:"touch-block-drag-ios",title:"Long-press block drag on a physical iOS device",profile:"ios",steps:["block-drag","block-drag-undo"]},
 {id:"touch-block-drag-android",title:"Long-press block drag on a physical Android device",profile:"android",steps:["block-drag","block-drag-undo"]},
 {id:"os-input-macos-dictation",title:"macOS dictation replaces a selected image and types at a gap",profile:"macos",steps:["image-replace","image-undo","gap-typing"],
  waiver:macosDictationWaiver},
 {id:"os-input-ios-keyboard",title:"iOS soft keyboard replaces a selected image and types at a gap",profile:"ios",steps:["image-replace","image-undo","gap-typing"]},
 {id:"os-input-android-keyboard",title:"Android soft keyboard replaces a selected image and types at a gap",profile:"android",steps:["image-replace","image-undo","gap-typing"]},
 {id:"os-input-windows-ime",title:"Windows IME (Japanese or Chinese) replaces a selected image and types at a gap",profile:"windows",steps:["image-replace","image-undo","gap-typing"],
  waiver:windowsImeWaiver},
]);

// ---------------------------------------------------------------------------------------------
// Result validation (shared by the server, which refuses malformed uploads, and the record script).

const isObject=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const isText=(value,max)=>typeof value==="string"&&value.length<=max;
export const resultByteLimit=4*1024*1024;

/** Throw a TypeError naming the first problem in a device result. */
export function validateResult(result){
 const fail=message=>{throw new TypeError(message);};
 if(!isObject(result))fail("A result must be a JSON object");
 if(result.format!==resultFormat||result.formatVersion!==resultFormatVersion)fail(`Expected ${resultFormat} version ${resultFormatVersion}`);
 if(!Object.hasOwn(profiles,result.profile))fail(`Unknown profile ${JSON.stringify(result.profile)}`);
 if(!isObject(result.device)||!isText(result.device.label,200)||!result.device.label.trim())fail("Name the device (model and OS version)");
 if(!isText(result.device.userAgent,1000))fail("Missing user agent");
 if(!isText(result.tester??"",200))fail("Tester name is too long");
 if(result.toolbar!==undefined&&result.toolbar!=="compact"&&result.toolbar!=="full")fail("Toolbar must be compact or full");
 if(!isObject(result.build))fail("Missing build information");
 for(const key of ["startedAt","finishedAt"])if(!isText(result[key],40)||Number.isNaN(Date.parse(result[key])))fail(`Invalid ${key}`);
 if(!Array.isArray(result.steps))fail("Missing steps");
 const seen=new Set();
 for(const entry of result.steps){
  if(!isObject(entry))fail("A step must be an object");
  const step=stepById(entry.id);
  if(!step)fail(`Unknown step ${JSON.stringify(entry.id)}`);
  if(!step.profiles.includes(result.profile))fail(`Step ${entry.id} is not part of the ${result.profile} profile`);
  if(seen.has(entry.id))fail(`Step ${entry.id} is recorded twice`);
  seen.add(entry.id);
  if(!outcomes.includes(entry.outcome))fail(`Step ${entry.id} has outcome ${JSON.stringify(entry.outcome)}`);
  if(!isText(entry.note??"",4000))fail(`Step ${entry.id} note is too long`);
  if((entry.outcome==="note"||entry.outcome==="skip")&&!entry.note?.trim())fail(`Step ${entry.id}: a ${entry.outcome} needs a note`);
  if(entry.outcome!=="skip"&&!isObject(entry.after))fail(`Step ${entry.id} has no recorded editor state`);
  if(entry.after!==undefined&&!isObject(entry.after.document))fail(`Step ${entry.id} has no recorded document`);
  if(entry.events!==undefined&&(!Array.isArray(entry.events)||entry.events.length>2000))fail(`Step ${entry.id} has an invalid event log`);
 }
 return result;
}
