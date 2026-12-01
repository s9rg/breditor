import {test} from "@playwright/test";
import {atomCaretSuite,directionAndWrapSuite} from "./atom-caret-support.mjs";
// Real keyboard caret reachability around a page-break block over the actual Rust/Wasm V4 owner
// (docs/RICH_FLOW_NAVIGATION.md, "Arrow keys and atoms"). Every step asserts the Rust selection.
atomCaretSuite(test,"break","page-break");
directionAndWrapSuite(test,"break","page-break",{after:"node:x",before:"node:x"});
