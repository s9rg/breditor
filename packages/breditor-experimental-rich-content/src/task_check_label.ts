/**
 * Accessible name of a task checkbox, shared by the live renderer (`render.ts`) and the static renderer
 * (`@breditor/editor` `renderStaticDocument`) so both name the same task identically.
 *
 * The name is the text of the task's lead text block (its text runs, without atoms), trimmed. A name longer than
 * `RICH_TASK_LABEL_MAX_CODE_POINTS` Unicode code points is cut to at most `RICH_TASK_LABEL_MAX_CODE_POINTS - 1`
 * code points on a grapheme cluster boundary (`Intl.Segmenter`, so a ZWJ emoji sequence, a flag or a base letter
 * with its combining marks is kept whole or dropped whole; where `Intl.Segmenter` is missing the cut falls back to
 * code point boundaries, never inside a surrogate pair, as it also does for a single cluster longer than the limit),
 * trimmed again and ended with "…", so it is at most the limit. The full task text stays readable in the task body
 * next to the checkbox; the bound only keeps a long task from making its checkbox name a paragraph that assistive
 * technology repeats on every focus. An empty lead block uses `fallback`: the UI catalog's `taskCheckFallbackLabel`
 * (English "Task completed").
 */

/** Longest task checkbox name, in Unicode code points, including the trailing "…" of a truncated name. */
export const RICH_TASK_LABEL_MAX_CODE_POINTS=120;

type GraphemeSegmenter=new(locale?:string,options?:{granularity:"grapheme"})=>{segment(input:string):Iterable<{segment:string}>};

/** Units the cut may fall between: grapheme clusters when `Intl.Segmenter` exists, code points otherwise. */
function cutUnits(text:string):string[]{
 const Segmenter=(Intl as unknown as {Segmenter?:GraphemeSegmenter}).Segmenter;
 if(!Segmenter)return Array.from(text);
 const units:string[]=[];for(const {segment} of new Segmenter(undefined,{granularity:"grapheme"}).segment(text))units.push(segment);return units;
}

/** The longest prefix of whole `units` that is at most `budget` code points. */
function prefix(units:readonly string[],budget:number):string{
 let kept="",points=0;
 for(const unit of units){const size=Array.from(unit).length;if(points+size>budget)break;kept+=unit;points+=size;}
 return kept.trimEnd();
}

/** The checkbox name for a task whose lead text is `text`; `fallback` when it is empty after trimming. */
export function richTaskCheckLabel(text:string,fallback:string):string{
 const trimmed=text.trim();
 if(!trimmed)return fallback;
 if(Array.from(trimmed).length<=RICH_TASK_LABEL_MAX_CODE_POINTS)return trimmed;
 const budget=RICH_TASK_LABEL_MAX_CODE_POINTS-1;
 // A single grapheme cluster longer than the budget (a letter under hundreds of combining marks) leaves no whole
 // cluster to keep; only then is it cut on code points so the name still starts with the task text.
 return `${prefix(cutUnits(trimmed),budget)||prefix(Array.from(trimmed),budget)}…`;
}
