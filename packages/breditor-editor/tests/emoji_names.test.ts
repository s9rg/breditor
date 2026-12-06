// Mechanical check of the opt-in `@breditor/editor/emoji-data` names against Unicode's emoji-test.txt.
// The data file is vendored (tests/fixtures/unicode, see its README); nothing is downloaded at test time.
import {describe,expect,it} from "vitest";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {applyRichEmojiSkinTone} from "../../breditor-experimental-rich-content/src/emoji.js";
import {emojiDatasetEn} from "../src/emoji_data.js";

const fixture=join(process.cwd(),"tests","fixtures","unicode","emoji-test-15.1.txt");
const pinnedSha256="d876ee249aa28eaa76cfa6dfaa702847a8d13b062aa488d465d0395ee8137ed9";
/** The newest Emoji version the subset may use (font coverage, docs/EMOJI.md). */
const newestEmojiVersion=12.1;
const tones=["light","medium-light","medium","medium-dark","dark"] as const;

interface UnicodeEmoji {readonly status:string;readonly version:number;readonly name:string;readonly group:string}
/** `code points ; status # emoji E<version> name`, grouped under `# group: <name>` headers. */
function parseEmojiTest(text:string):Map<string,UnicodeEmoji>{
 const table=new Map<string,UnicodeEmoji>();let group="";
 for(const line of text.split("\n")){
  const header=/^# group: (.+)$/.exec(line);if(header){group=header[1]!.trim();continue;}
  const row=/^([0-9A-F]+(?: [0-9A-F]+)*)\s*;\s*([a-z-]+)\s*#\s*\S+\s+E(\d+\.\d+)\s+(.+)$/.exec(line);
  if(!row)continue;
  const emoji=String.fromCodePoint(...row[1]!.split(" ").map(code=>Number.parseInt(code,16)));
  table.set(emoji,{status:row[2]!,version:Number(row[3]),name:row[4]!.trim(),group});
 }
 return table;
}
/** Unicode group name to the dataset's category id (`Smileys & Emotion` → `smileys-emotion`). */
const categoryOf=(group:string)=>group.toLowerCase().replace(/ & /g,"-").replace(/ /g,"-");

describe("built-in emoji names against Unicode emoji-test.txt",()=>{
 const text=readFileSync(fixture,"utf8"),table=parseEmojiTest(text);
 it("uses the pinned, unmodified Emoji 15.1 test file",()=>{
  expect(createHash("sha256").update(readFileSync(fixture)).digest("hex")).toBe(pinnedSha256);
  expect(text).toMatch(/^# Version: 15\.1$/m);
  expect(emojiDatasetEn.emojiVersion).toBe("15.1");
  expect(table.size).toBeGreaterThan(5000);
 });
 it("names every entry exactly as emoji-test.txt, fully qualified, in its Unicode group, from Emoji 12.1 or earlier",()=>{
  const problems:string[]=[];let checked=0;
  for(const category of emojiDatasetEn.categories)for(const entry of category.emoji){
   checked++;
   const unicode=table.get(entry.emoji);
   if(!unicode){problems.push(`${entry.emoji} ${entry.name}: not in emoji-test.txt`);continue;}
   if(unicode.status!=="fully-qualified")problems.push(`${entry.emoji} ${entry.name}: ${unicode.status}`);
   if(unicode.name!==entry.name)problems.push(`${entry.emoji} ${entry.name}: Unicode name is "${unicode.name}"`);
   if(unicode.version>newestEmojiVersion)problems.push(`${entry.emoji} ${entry.name}: E${unicode.version}`);
   if(categoryOf(unicode.group)!==category.id)problems.push(`${entry.emoji} ${entry.name}: group ${unicode.group}, category ${category.id}`);
   // Every skin-toned variant the picker can produce is a fully qualified sequence of the same release window.
   if(entry.tone)for(const tone of tones){
    const toned=applyRichEmojiSkinTone(entry,tone),row=table.get(toned);
    if(!row||row.status!=="fully-qualified"||row.version>newestEmojiVersion)problems.push(`${entry.emoji} ${entry.name} (${tone}): ${row?`${row.status} E${row.version}`:"not in emoji-test.txt"}`);
    // Unicode inserts the tone after the first name part: `thumbs up: light skin tone`, `person: light skin tone, beard`.
    else if(row.name.replace(`${tone} skin tone, `,"").replace(`: ${tone} skin tone`,"")!==entry.name)problems.push(`${toned}: Unicode name "${row.name}" is not "${entry.name}" with ${tone} skin tone`);
   }
  }
  expect(checked).toBe(1228);
  expect(problems).toEqual([]);
 });
});
