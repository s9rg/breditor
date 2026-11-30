/**
 * Accessible name of a task checkbox, shared by the live renderer (`render.ts`) and the static renderer
 * (`@breditor/editor` `renderStaticDocument`) so both name the same task identically.
 *
 * The name is the text of the task's lead text block (its text runs, without atoms), trimmed. A name longer than
 * `RICH_TASK_LABEL_MAX_CODE_POINTS` Unicode code points is cut to `RICH_TASK_LABEL_MAX_CODE_POINTS - 1` code points
 * (never inside a surrogate pair), trimmed again and ended with "…", so it is at most the limit. The full task text
 * stays readable in the task body next to the checkbox; the bound only keeps a long task from making its checkbox
 * name a paragraph that assistive technology repeats on every focus. An empty lead block uses `fallback`: the UI
 * catalog's `taskCheckFallbackLabel` (English "Task completed").
 */

/** Longest task checkbox name, in Unicode code points, including the trailing "…" of a truncated name. */
export const RICH_TASK_LABEL_MAX_CODE_POINTS=120;

/** The checkbox name for a task whose lead text is `text`; `fallback` when it is empty after trimming. */
export function richTaskCheckLabel(text:string,fallback:string):string{
 const trimmed=text.trim();
 if(!trimmed)return fallback;
 const points=Array.from(trimmed);
 if(points.length<=RICH_TASK_LABEL_MAX_CODE_POINTS)return trimmed;
 return `${points.slice(0,RICH_TASK_LABEL_MAX_CODE_POINTS-1).join("").trimEnd()}…`;
}
