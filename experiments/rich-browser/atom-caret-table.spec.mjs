import {test,expect} from "@playwright/test";
import {directionAndWrapSuite,settle,mountAtoms,at,blocks,errors,caret,node,press,focusAt,caretRootIndex,caretOffset} from "./atom-caret-support.mjs";
// Real keyboard caret reachability around a table over the actual Rust/Wasm V4 owner
// (docs/RICH_FLOW_NAVIGATION.md, "Arrow keys and atoms"). A table is a whole-node flow stop for
// logical navigation, but adjacent arrows enter its cells; leaving its first/last cell where no
// stop exists beyond it selects the whole table. Every step asserts the Rust selection.
// Cells hold paragraphs "<table>-r1a-p" / "<table>-r1b-p" with texts "<table>-r1a" / "<table>-r1b".

test("table: arrows from adjacent text enter the first/last cell and a selected table leaves to text",async({page})=>{
 await mountAtoms(page,["p:a:Before","table:x","p:b:After"]);
 await focusAt(page,caret("a",6));
 expect(await press(page,["ArrowRight"])).toEqual(["x-r1a-p:0"]);
 await focusAt(page,caret("a",3));
 expect(await press(page,["ArrowDown"])).toEqual(["x-r1a-p:0"]);
 await focusAt(page,caret("b",0));
 expect(await press(page,["ArrowLeft"])).toEqual(["x-r1b-p:5"]);
 await focusAt(page,caret("b",3));
 // Up keeps the caret column: near the line start that is the first column, entered at its end.
 expect(await press(page,["ArrowUp"])).toEqual(["x-r1a-p:5"]);
 await focusAt(page,node("x"));
 expect(await press(page,["ArrowDown"])).toEqual(["b:0"]);
 await focusAt(page,node("x"));
 expect(await press(page,["ArrowRight"])).toEqual(["b:0"]);
 await focusAt(page,node("x"));
 expect(await press(page,["ArrowUp"])).toEqual(["a:6"]);
 await focusAt(page,node("x"));
 expect(await press(page,["ArrowLeft"])).toEqual(["a:6"]);
 expect(await blocks(page)).toEqual(["p:Before","table","p:After"]);
 expect(await errors(page)).toEqual([]);
});

test("table: as the first and last block, leaving the edge cell selects the table for Shift+Enter/Enter",async({page})=>{
 await mountAtoms(page,["table:x","p:b:After"]);
 await focusAt(page,caret("x-r1a-p",0));
 expect(await press(page,["ArrowLeft","ArrowLeft","ArrowUp"])).toEqual(["node:x","node:x","node:x"]);
 await focusAt(page,caret("x-r1a-p",2));
 expect(await press(page,["ArrowUp"])).toEqual(["node:x"]);
 await page.keyboard.press("Shift+Enter");
 expect(await blocks(page)).toEqual(["p:","table","p:After"]);
 expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([0,"0"]);
 await page.keyboard.type("Lead");
 expect(await press(page,["ArrowRight"])).toEqual(["x-r1a-p:0"]);
 await mountAtoms(page,["p:a:Before","table:x"]);
 await focusAt(page,caret("x-r1b-p",5));
 expect(await press(page,["ArrowRight","ArrowDown","ArrowRight"])).toEqual(["node:x","node:x","node:x"]);
 await focusAt(page,caret("x-r1a-p",1));
 expect(await press(page,["ArrowDown"])).toEqual(["node:x"]);
 await page.keyboard.press("Enter");
 expect(await blocks(page)).toEqual(["p:Before","table","p:"]);
 expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([2,"0"]);
 await page.keyboard.type("Tail");
 expect(await blocks(page)).toEqual(["p:Before","table","p:Tail"]);
 // With text beyond the table, leaving its last cell reaches that text instead.
 await focusAt(page,caret("x-r1b-p",5));
 await page.keyboard.press("ArrowRight");
 expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([2,"0"]);
 await page.keyboard.press("ArrowUp");await settle(page);
 expect(await at(page)).toBe("x-r1a-p:5");
 expect(await errors(page)).toEqual([]);
});

test("table: the only block, Enter and Undo/Redo keep a caret",async({page})=>{
 await mountAtoms(page,["table:x"]);
 await focusAt(page,node("x"));
 expect(await press(page,["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"])).toEqual(["node:x","node:x","node:x","node:x"]);
 await page.keyboard.press("Enter");
 expect(await blocks(page)).toEqual(["table","p:"]);
 expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([1,"0"]);
 await page.keyboard.press("ControlOrMeta+z");
 expect(await blocks(page)).toEqual(["table"]);
 expect(await at(page)).toBe("node:x");
 await page.keyboard.press("ControlOrMeta+Shift+z");
 expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([1,"0"]);
 expect(await errors(page)).toEqual([]);
});

test("table: two adjacent tables are separate stops; edge cells cross into the neighbour",async({page})=>{
 await mountAtoms(page,["p:a:Before","table:x","table:y","p:b:After"]);
 await focusAt(page,node("x"));
 expect(await press(page,["ArrowDown","ArrowDown","ArrowUp","ArrowUp","ArrowUp"])).toEqual(["node:y","b:0","y-r1a-p:5","x-r1b-p:5","a:6"]);
 await focusAt(page,caret("x-r1b-p",5));
 expect(await press(page,["ArrowRight"])).toEqual(["y-r1a-p:0"]);
 expect(await press(page,["ArrowLeft"])).toEqual(["x-r1b-p:5"]);
 await focusAt(page,node("x"));
 await page.keyboard.press("Enter");
 expect(await blocks(page)).toEqual(["p:Before","table","p:","table","p:After"]);
 expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([2,"0"]);
 const between=await at(page);
 expect(await press(page,["ArrowRight","ArrowLeft"])).toEqual(["y-r1a-p:0",`${between}`]);
 expect(await errors(page)).toEqual([]);
});

test("table: Shift+Enter beside a table is a soft break; typing replaces a selected table",async({page})=>{
 await mountAtoms(page,["p:a:Before","table:x","p:b:After"]);
 await focusAt(page,caret("a",6));
 await page.keyboard.press("Shift+Enter");
 expect(await blocks(page)).toEqual(["p:Before\n","table","p:After"]);
 expect(await at(page)).toBe("a:7");
 expect(await press(page,["ArrowRight"])).toEqual(["x-r1a-p:0"]);
 await focusAt(page,caret("b",0));
 await page.keyboard.press("Shift+Enter");
 expect(await blocks(page)).toEqual(["p:Before\n","table","p:\nAfter"]);
 await focusAt(page,node("x"));
 await page.keyboard.type("Q");
 expect(await blocks(page)).toEqual(["p:Before\n","p:Q","p:\nAfter"]);
 expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([1,"1"]);
 await page.keyboard.press("ControlOrMeta+z");
 expect(await blocks(page)).toEqual(["p:Before\n","table","p:\nAfter"]);
 expect(await at(page)).toBe("node:x");
 expect(await errors(page)).toEqual([]);
});

test("table: deleting the last table and Select All + Delete always leave a caret, through Undo/Redo",async({page})=>{
 await mountAtoms(page,["table:x"]);
 await focusAt(page,caret("x-r1a-p",0));
 await page.keyboard.press("ArrowUp");await settle(page);
 expect(await at(page)).toBe("node:x");
 await page.keyboard.press("Backspace");
 expect(await blocks(page)).toEqual(["p:"]);
 expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([0,"0"]);
 await page.keyboard.press("ControlOrMeta+z");
 expect(await blocks(page)).toEqual(["table"]);
 expect(await at(page)).toBe("node:x");
 await page.keyboard.press("ControlOrMeta+Shift+z");
 expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([0,"0"]);
 await mountAtoms(page,["table:x","table:y"]);
 await focusAt(page,caret("y-r1b-p",2));
 await page.keyboard.press("ControlOrMeta+a");
 expect(await at(page)).toBe("document");
 await page.keyboard.press("Delete");
 expect(await blocks(page)).toEqual(["p:"]);
 expect([await caretRootIndex(page),await caretOffset(page)]).toEqual([0,"0"]);
 await page.keyboard.press("ControlOrMeta+z");
 expect(await blocks(page)).toEqual(["table","table"]);
 expect(await at(page)).toBe("document");
 await page.keyboard.press("ControlOrMeta+Shift+z");
 await page.keyboard.type("A");
 expect(await blocks(page)).toEqual(["p:A"]);
 expect(await errors(page)).toEqual([]);
});

directionAndWrapSuite(test,"table","table",{after:"x-r1a-p:0",before:"x-r1b-p:5",column:"x"});
