// Internal: how a presentation model's document differs from the model read before it. Kept out of
// `RichModel`, whose shape is part of the frozen editor API.
import type {ElementNode} from "./model.js";
/** The model was read from the one whose root is `from` by replacing `removed` top-level blocks at `start`
 * with `added` reparsed ones. The document JSON outside them is identical, and the other blocks are the same objects. */
export type RichModelChange=Readonly<{from:ElementNode;start:number;removed:number;added:number}>;
const changes=new WeakMap<object,RichModelChange>();
export const modelChange=(model:object):RichModelChange|undefined=>changes.get(model);
export const recordModelChange=(model:object,change:RichModelChange):void=>{changes.set(model,change);};
