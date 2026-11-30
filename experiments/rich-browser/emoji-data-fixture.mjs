import {readFileSync} from "node:fs";
import {stripTypeScriptTypes} from "node:module";

// The opt-in data entry has no runtime imports and needs no editor SDK build.
const source = readFileSync(new URL("../../packages/breditor-editor/src/emoji_data.ts", import.meta.url), "utf8");
export const emojiDataModule = stripTypeScriptTypes(source);
