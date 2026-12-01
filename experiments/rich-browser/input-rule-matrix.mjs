// The browser input-rule matrix (docs/RICH_INPUT_RULES.md, "Rule matrix"), shared by the local and shared
// IME specs. It mirrors crates/breditor-core/tests/support/input_rule_matrix.rs, where Rust proves every
// native kind is covered and checks in the resulting labels (crates/breditor-core/tests/fixtures/
// input-rule-matrix-labels.json, derived from the native kind catalog and typography registry). Here
// `coverage` checks that list, the browser registries (rule ids, TYPOGRAPHY_RULE_GROUPS and the emoji
// shortcode id) and every native label against the table, so a new native or browser rule fails the spec.
import {readFileSync} from "node:fs";
const md=(label,prefix,trigger=" ",fixture="body",caret=0)=>({label,rule:"markdown-v1",prefix,trigger,fixture,caret});
export const markdownCases=[
 ...["#","##","###","####","#####","######"].map((marker,i)=>md(`heading-${i+1}`,marker)),
 md("list-bullet","-"),md("list-bullet","+"),md("list-bullet","*"),md("list-ordered","1."),md("list-ordered","7)"),
 md("blockquote",">"),md("task-false","[ ]"),md("task-true","[x]"),md("task-true","[X]"),md("code","```"),md("code-language","```rust"),
 md("horizontal-rule","---"),md("horizontal-rule","***"),md("horizontal-rule","___"),
 md("inline-strong","a **b*","*"),md("inline-strong","a __b_","_"),md("inline-italic","a *b","*"),md("inline-italic","a _b","_"),
 md("inline-strike","a ~~b~","~"),md("inline-code","a `b","`"),
 md("list-join-bullet","-"," ","after-bullets"),md("list-join-ordered","2."," ","after-numbers"),
 md("task-join-false","[ ]"," ","after-tasks"),md("task-join-true","[x]"," ","after-tasks"),
 md("list-item-task-false","[ ]"," ","bullet-item"),md("list-item-task-true","[x]"," ","bullet-item"),
 // Enter is a key, never composed text: its composition rows only compose the (empty) prefix.
 md("code-exit",""," ","code",3),
].map(c=>c.label==="code-exit"?{...c,trigger:"\n",key:"Enter"}:c);
export const autolinkCases=[{label:"link",rule:"autolink-v1",prefix:"see https://example.com/a",trigger:" ",fixture:"body",caret:0},{label:"link",rule:"autolink-v1",prefix:"www.example.com",trigger:" ",fixture:"body",caret:0},
 // Enter is autolink's second boundary: one split-and-link call. A peer's literal form is the same text plus an
 // ordinary block split (`split`), never a line feed inside the paragraph.
 {label:"link",rule:"autolink-v1",prefix:"see https://example.com/a",trigger:"\n",key:"Enter",split:true,fixture:"body",caret:0}];
const typography={ellipsis:["wait..","."],enDash:["a --"," "],emDash:["a ---"," "],quotesPrimary:["say ","\""],quotesSecondary:["it","'"],
 copyright:["(c",")"],registeredTrademark:["(r",")"],trademark:["(tm",")"],oneHalf:["a 1/2"," "],oneThird:["a 1/3"," "],twoThirds:["a 2/3"," "],
 oneQuarter:["a 1/4"," "],threeQuarters:["a 3/4"," "],lessThanOrEqual:["a <","="],greaterThanOrEqual:["a >","="],notEqual:["a !","="],
 arrowLeft:["a <-"," "],arrowRight:["a ->"," "],servicemark:["(sm",")"],plusMinus:["+/","-"],laquo:["a <","<"],raquo:["a >",">"],
 superscriptTwo:["x^","2"],superscriptThree:["x^","3"]};
export const typographyCases=Object.entries(typography).map(([name,[prefix,trigger]])=>({label:`typography-${name}`,rule:"typography-v1",prefix,trigger,fixture:"body",caret:0}));
export const emojiCases=[{label:"emoji-shortcode",rule:"emoji-shortcode-v1",prefix:"Hi :smile",trigger:":",fixture:"body",caret:0}];
export const cases=[...markdownCases,...autolinkCases,...typographyCases,...emojiCases];
/**
 * The `:` emoji menu (docs/EMOJI.md): a typed `:query` opens it and Enter or Tab accepts the first option as one
 * guarded replacement. Not a rule row: the accepted key is consumed, so the literal reference is the typed query
 * (`literal`), which one Undo restores. `with-peer` gives a peer a second block to edit while the menu is open.
 */
export const emojiMenuCases=["Enter","Tab"].map(accept=>({label:`emoji-menu-${accept.toLowerCase()}`,rule:"emoji-menu",prefix:"Hi :smi",accept,literal:"Hi :smi",converted:"Hi \u{1F603}",fixture:"with-peer",caret:0}));
/** Every typography group, including the non-default `misc`, so each registered rule is live. */
export const allTypography={rule:"typography-v1",include:["typography","quotes","symbols","mathematical","misc"]};
/** Every label the native registries can produce, as the Rust matrix test checks it in. */
export const nativeLabels=JSON.parse(readFileSync(new URL("../../crates/breditor-core/tests/fixtures/input-rule-matrix-labels.json",import.meta.url),"utf8"));
/** The browser registries (input-rule ids, typography rules, the emoji shortcode rule) and every native label. */
export function coverage({ruleIds,typographyGroups,emojiRuleId}){
 const missing=[];
 for(const label of nativeLabels)if(!cases.some(c=>c.label===label))missing.push(label);
 for(const id of [...ruleIds,emojiRuleId])if(!cases.some(c=>c.rule===id))missing.push(id);
 for(const name of Object.values(typographyGroups).flat())if(!cases.some(c=>c.label===`typography-${name}`))missing.push(name);
 return missing;
}
/** Block ids the fixtures name; a split allocates a fresh (random) id for its new block. */
const fixtureBlocks=new Set(["body","l","lp","li","tl","ti","tp","intro","peer"]);
/**
 * A document JSON comparable across mounts: for `split` rows the id of each block the split created is replaced by
 * a placeholder, since every writer allocates its own. Every other row compares the exact JSON.
 */
export function comparable(c,json){
 if(!c.split)return json;
 return JSON.stringify(JSON.parse(json),(key,value)=>key==="breditor/block-id"&&!fixtureBlocks.has(value)?"<split>":value);
}
/** A key that is no trigger under any rule: typed after literal input, it never converts it. */
export const NEUTRAL="z";
/** In-page fixture builder source: children for each named fixture (block `body` receives input). */
export const fixtures=`(name)=>{
 const el=(type,id,children=[],properties={})=>({kind:"element",type:"breditor/"+type,entityId:null,properties:{"breditor/block-id":id,...properties},children});
 const p=(id,text="",type="paragraph")=>el(type,id,text?[{kind:"text",text,formats:[]}]:[]);
 const item=children=>el("list-item","li",children);
 switch(name){
  case "body":return [p("body")];
  case "with-peer":return [p("peer","peer"),p("body")];
  case "after-bullets":return [el("bullet-list","l",[item([p("lp","one")])]),p("body")];
  case "after-numbers":return [el("ordered-list","l",[item([p("lp","one")])],{"breditor/start":1}),p("body")];
  case "after-tasks":return [el("task-list","tl",[el("task-item","ti",[p("tp","one")],{"breditor/checked":false})]),p("body")];
  case "bullet-item":return [el("bullet-list","l",[item([p("body","one")])])];
  case "code":return [p("intro","code"),p("body","x\\n\\n","code-block")];
  default:throw Error("unknown fixture "+name);
 }
}`;
