/** Default bullet markers by list nesting depth: disc, circle, square, then the cycle repeats.
 *
 * Rich V1–V4 store no bullet marker style (the V4 `list-style` property is closed to ordered lists and
 * codes 1–5), so a marker is derived from structure exactly as the live and static renderers derive it
 * (`bulletListMarker` in `@breditor/experimental-rich-content/rendering`); DOCX export writes the same
 * cycle as `•`, `◦`, `▪` per level. */
export const bulletMarkers=["disc","circle","square"] as const;
export type BulletMarker=typeof bulletMarkers[number];
/** Default marker of a bullet list with `depth` ancestor lists (bullet, numbered or task). */
export function bulletMarker(depth:number):BulletMarker{return bulletMarkers[depth%3]!;}
/** The marker HTML must carry explicitly: browsers already draw disc, circle and square at depths 0–2 and
 * keep square below that, so only depth 3 and deeper need it. */
export function explicitBulletMarker(depth:number):BulletMarker|undefined{return depth<3?undefined:bulletMarker(depth);}
/** Native list containers that each count as one nesting level. */
export function isListContainer(type:string):boolean{
  return type==="breditor/bullet-list"||type==="breditor/ordered-list"||type==="breditor/task-list";
}
/** A bullet marker keyword from CSS `list-style-type` or an HTML `<ul type>` token (ASCII case-insensitive,
 * as HTML maps the attribute); `undefined` for anything else. */
export function bulletMarkerKeyword(value:string|undefined):BulletMarker|undefined{
  const lower=value?.trim().toLowerCase();return bulletMarkers.find(marker=>marker===lower);
}
/** Word bullet glyphs: Unicode forms plus the Symbol/Wingdings private-use code points Word writes
 * (`U+F0B7` Symbol bullet, `U+F0A7` Wingdings square, `U+F06C`/`U+F06E` Wingdings disc/square) and
 * Word's Courier New `o` for the hollow circle. */
const glyphs:ReadonlyMap<string,BulletMarker>=new Map([
  ["•","disc"],["●","disc"],["·","disc"],["","disc"],["","disc"],
  ["◦","circle"],["○","circle"],["o","circle"],
  ["▪","square"],["■","square"],["","square"],["","square"],
]);
/** The default-cycle marker a DOCX bullet glyph draws, or `undefined` for any other glyph. */
export function bulletMarkerOfGlyph(glyph:string):BulletMarker|undefined{return glyphs.get(glyph.trim());}
