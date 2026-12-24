/**
 * Email-client corpus definitions, RFC 5322 message assembly and the results-record parser
 * (docs/EMAIL_CLIENT_QUALIFICATION.md). Pure: no Wasm, no network, no mail account.
 *
 * Only reserved example domains appear here (RFC 2606: example.com, example.org).
 */
import {createHash} from "node:crypto";

export const corpusFormat="breditor/email-client-corpus";
export const qualificationFormat="breditor/email-client-qualification";
export const corpusFrom="Breditor email corpus <corpus@example.com>";
export const corpusTo="Email client check <inbox@example.org>";
/** Fixed so regenerated corpora from the same build are byte-identical. */
export const corpusDate="Tue, 22 Dec 2026 09:00:00 +0000";

/**
 * Clients the owner checks. `required: false` may be marked n/a with a reason. `waived` clients are
 * not required for V1 by owner decision; the sheet labels them `waived` instead of `optional`.
 */
export const emailClients=Object.freeze([
 {id:"apple-mail-macos",name:"Apple Mail on macOS",required:true},
 {id:"apple-mail-ios",name:"Apple Mail on iPhone or iPad",required:true},
 {id:"gmail-web",name:"Gmail in a desktop browser",required:true},
 {id:"gmail-mobile",name:"Gmail app on iOS or Android",required:true},
 {id:"outlook-web",name:"Outlook on the web (outlook.com or Microsoft 365)",required:false,waived:"Owner decision 2026-12-23: Outlook is waived for V1"},
 {id:"outlook-desktop",name:"New Outlook for Windows or Outlook for Mac",required:false,waived:"Owner decision 2026-12-23: Outlook is waived for V1"},
 {id:"outlook-classic-windows",name:"Classic Outlook for Windows (Word rendering engine)",required:false,waived:"Owner decision 2026-12-23: Outlook is waived for V1"},
].map(Object.freeze));

/** Images the corpus embeds. `source` names the generator; bytes are produced by the build script. */
export const corpusImages=Object.freeze([
 {id:"hero",file:"hero.png",mime:"image/png",width:560,height:200,alt:"Gradient banner"},
 {id:"thumb",file:"thumb.png",mime:"image/png",width:120,height:120,alt:"Square thumbnail"},
 {id:"animated",file:"animated.gif",mime:"image/gif",width:4,height:4,alt:"Three-frame animation"},
].map(Object.freeze));
/** Absolute placeholder the exporter accepts (image URLs must be canonical http(s)); the build swaps it per transport. */
export const imagePlaceholderBase="https://images.example.com/breditor-email-corpus/";

const lorem="Breditor writes every presentation as an inline style, so the message keeps its look where clients strip style sheets.";
/**
 * Representative documents. `html` is Breditor HTML input, admitted by the native V6 owner and exported with
 * `exportEmailHtml`. `lookFor` is the per-document checklist (also in docs/EMAIL_CLIENT_QUALIFICATION.md).
 */
export const corpusDocuments=Object.freeze([
 {id:"01-text-and-headings",title:"Text and headings",language:"en",direction:"ltr",preset:{width:600,preheader:"Headings, emphasis, colors and sizes"},
  html:'<h1>Heading level one</h1><h2>Heading level two</h2><h3>Heading level three</h3><h4>Heading level four</h4>'+
   `<p>${lorem}</p>`+
   '<p><strong>Bold</strong>, <em>italic</em>, <u>underlined</u>, <s>struck</s>, x<sub>2</sub> and y<sup>3</sup>.</p>'+
   '<p><span style="color:#cc0000">Red text</span>, <span style="background-color:#ffff00">yellow highlight</span>, '+
   '<span style="font-size:24px">24 px text</span>, <span style="font-size:12px">12 px text</span>.</p>'+
   '<p><span style="font-family:serif">Serif family</span>, <span style="font-family:monospace">Monospace family</span>, <span style="font-family:system-ui">System family</span>.</p>',
  lookFor:["Four heading sizes in decreasing order, all bold","Bold, italic, underline, strike-through, subscript 2 and superscript 3","Red text, yellow highlight behind text, visibly larger 24 px and smaller 12 px text","Serif, monospace and sans-serif families differ","Inbox preview line reads \"Headings, emphasis, colors and sizes\" and the preheader is not visible in the body"]},
 {id:"02-lists",title:"Lists",language:"en",direction:"ltr",preset:{width:600},
  html:'<ul><li><p>Bullet one</p><ul><li><p>Nested bullet</p><ul><li><p>Third level</p></li></ul></li></ul></li><li><p>Bullet two</p></li></ul>'+
   '<ol><li><p>First</p></li><li><p>Second</p><ol type="a"><li><p>Lettered a</p></li><li><p>Lettered b</p></li></ol></li><li><p>Third</p></li></ol>'+
   '<ol start="7"><li><p>Starts at seven</p></li><li><p>Eight</p></li></ol>'+
   '<ol type="I"><li><p>Roman one</p></li><li><p>Roman two</p></li></ol>'+
   '<ul><li><input type="checkbox" disabled checked><p>Done task</p></li><li><input type="checkbox" disabled><p>Open task</p></li></ul>',
  lookFor:["Bullets nest three levels with increasing indent","Ordered list 1, 2, 3 with a nested a, b","A list that starts at 7 (7, 8)","Roman numerals I, II","Task list shows a checked and an unchecked box (or a clear text fallback)"]},
 {id:"03-tables",title:"Tables",language:"en",direction:"ltr",preset:{width:640},
  html:'<table><caption><p>Quarterly totals</p></caption><colgroup><col width="200"><col width="120"><col width="120"></colgroup><tbody>'+
   '<tr><th><p>Region</p></th><th><p>Q1</p></th><th><p>Q2</p></th></tr>'+
   '<tr><td><p>North</p></td><td><p style="text-align:right">1,200</p></td><td><p style="text-align:right">1,350</p></td></tr>'+
   '<tr><td><p>South</p></td><td><p style="text-align:right">980</p></td><td><p style="text-align:right">1,020</p></td></tr>'+
   '<tr><td colspan="2"><div data-breditor-cell-partition="1" data-breditor-cell-row="0" data-breditor-cell-column="0" data-breditor-cell-header="0"><p>Merged across two columns</p></div>'+
   '<div data-breditor-cell-partition="1" data-breditor-cell-row="0" data-breditor-cell-column="1" data-breditor-cell-header="0"><p></p></div></td><td><p style="text-align:right">2,370</p></td></tr>'+
   '</tbody></table><p>Text after the table.</p>',
  lookFor:["Every cell has a thin gray border and the borders are collapsed (no double lines)","Header row is bold","Numbers are right-aligned","The merged cell spans two columns","Caption \"Quarterly totals\" is shown","Column widths roughly 200 / 120 / 120 px; the table does not overflow the 640 px column"]},
 {id:"04-images",title:"Images",language:"en",direction:"ltr",preset:{width:600,background:"#e8eef5"},
  html:'<figure><img src="IMG:hero" alt="Gradient banner" width="560" height="200"><figcaption><p>Caption under a block image</p></figcaption></figure>'+
   '<p>The next image links to example.com.</p>'+
   '<figure><a href="https://www.example.com/"><img src="IMG:thumb" alt="Square thumbnail" width="120" height="120"></a></figure>'+
   '<figure><img src="IMG:animated" alt="Three-frame animation" width="64" height="64"></figure>'+
   '<p>Text after the images.</p>',
  lookFor:["Banner image shows at 560 x 200 (or scaled down to the column on narrow screens) with its caption below","Images are shown without having to click \"show images\" for embedded (cid) images; note it if the client asks","The thumbnail is a link to https://www.example.com/","The small animation (scaled to 64 px) cycles through three colors, or note that the client shows only the first frame","No image overflows the content column"]},
 {id:"05-links-code-quotes",title:"Links, code and quotes",language:"en",direction:"ltr",preset:{width:600},
  html:'<p>An <a href="https://www.example.com/docs">ordinary link</a>, a <a href="https://www.example.org/" target="_blank" rel="noopener noreferrer">link that opens a new window</a> and <a href="mailto:someone@example.com">a mailto link</a>.</p>'+
   '<p>Inline <code>code()</code> in a sentence.</p>'+
   '<pre><code class="language-ts">function greet(name: string) {\n  return `Hello, ${name}`;\n}</code></pre>'+
   '<blockquote><p>A quoted paragraph.</p><p>Second quoted paragraph.</p></blockquote><hr><p>Text after a horizontal rule.</p>'+
   '<details open><summary>Summary line</summary><p>Details body text.</p></details>',
  lookFor:["Links are blue and underlined and go to example.com / example.org; the mailto link opens a compose window to someone@example.com (do not send)","Inline code is monospace","The code block keeps its line breaks and two-space indentation in a monospace font","Block quote has a left border and indent","A horizontal rule is visible","The details block shows its summary and body (clients may not collapse it)"]},
 {id:"06-alignment",title:"Alignment and spacing",language:"en",direction:"ltr",preset:{width:600},
  html:'<p style="text-align:left">Left aligned paragraph.</p><p style="text-align:center">Centered paragraph.</p><p style="text-align:right">Right aligned paragraph.</p>'+
   `<p style="text-align:justify">Justified paragraph. ${lorem} ${lorem}</p>`+
   '<p style="text-align:start">Start aligned paragraph (left in left-to-right text).</p><p style="text-align:end">End aligned paragraph (right in left-to-right text).</p>'+
   '<p style="line-height:200%">Double line height paragraph that wraps onto a second line so the spacing between its lines is visible in every client.</p>'+
   '<p style="margin-inline-start:2em">Indented paragraph.</p><h2 style="text-align:center">Centered heading</h2>',
  lookFor:["Left, centered and right paragraphs align accordingly","Justified paragraph has straight left and right edges","Start/end paragraphs align left/right (logical alignment falls back to physical)","The double line-height paragraph has visibly larger line spacing","The indented paragraph is indented","The heading is centered"]},
 {id:"07-rtl",title:"Right-to-left",language:"he",direction:"rtl",preset:{width:600,preheader:"Right-to-left page"},
  html:'<h1>כותרת ראשית</h1><p>זוהי פסקה בעברית עם <strong>הדגשה</strong> ו<a href="https://www.example.com/">קישור</a>.</p>'+
   '<ul><li><p>פריט ראשון</p></li><li><p>פריט שני</p></li></ul><ol><li><p>אחד</p></li><li><p>שניים</p></li></ol>'+
   '<p dir="ltr">An embedded left-to-right paragraph.</p>'+
   '<p lang="ar" dir="rtl">فقرة باللغة العربية.</p>'+
   '<table><tbody><tr><th><p>עמודה א</p></th><th><p>עמודה ב</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table>',
  lookFor:["Hebrew text is right-aligned and reads right to left","List bullets and numbers are on the right side","The English paragraph reads left to right, with its full stop at the right end","The Arabic paragraph renders joined Arabic letters, right-aligned","Table column order is mirrored (column A on the right)"]},
 {id:"08-layout-preset",title:"Narrow fixed-width layout",language:"en",direction:"ltr",preset:{width:420,background:"#1f2937",contentBackground:"#fffbeb",preheader:"Dark page, cream column, 420 px wide"},
  html:`<h2>Narrow column</h2><p>${lorem}</p><p>${lorem}</p>`+
   '<table role="presentation"><colgroup><col width="180"><col width="180"></colgroup><tbody><tr><td><p>Left column</p></td><td><p>Right column</p></td></tr></tbody></table>',
  lookFor:["A dark page background fills the whole message area","The cream content column is centered and about 420 px wide on desktop","On a phone the column shrinks to the screen width without horizontal scrolling","Inbox preview line reads \"Dark page, cream column, 420 px wide\"","The layout table shows \"Left column\" and \"Right column\" side by side with no grid lines","Dark mode: note how the client inverts colors (record it; inversion alone is not a failure if text stays readable)"]},
 {id:"09-no-preset",title:"Page without a layout preset",language:"en",direction:"ltr",
  html:`<h2>No preset</h2><p>${lorem}</p><ul><li><p>The content root is the page body.</p></li></ul>`,
  lookFor:["Content starts at the client's default margin with no colored background or centered column","Text, heading and list render as in the other messages"]},
 {id:"10-wide-table",title:"Table wider than the column",language:"en",direction:"ltr",preset:{width:600},
  html:'<p>Eight 200 px columns: 1,600 px authored, in a 600 px column.</p>'+
   '<table><caption><p>Weekly schedule</p></caption><colgroup>'+'<col width="200">'.repeat(8)+'</colgroup><tbody>'+
   '<tr>'+["Team","Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(day=>`<th><p>${day}</p></th>`).join("")+'</tr>'+
   '<tr><td><p>Support</p></td><td><p>https://www.example.com/rota/without/any/spaces</p></td><td><p>Supercalifragilisticexpialidocious</p></td>'+
   ["9-17","9-17","9-15","Off","Off"].map(hours=>`<td><p style="text-align:right">${hours}</p></td>`).join("")+'</tr>'+
   '<tr><td colspan="2"><div data-breditor-cell-partition="1" data-breditor-cell-row="0" data-breditor-cell-column="0" data-breditor-cell-header="0"><p>Merged across two columns</p></div>'+
   '<div data-breditor-cell-partition="1" data-breditor-cell-row="0" data-breditor-cell-column="1" data-breditor-cell-header="0"><p></p></div></td>'+
   '<td><table><colgroup><col width="150"><col width="150"></colgroup><tbody><tr><td><p>Nested A</p></td><td><p>Nested B</p></td></tr></tbody></table></td>'+
   ["8-16","8-16","8-12","Off","Off"].map(hours=>`<td><p style="text-align:right">${hours}</p></td>`).join("")+'</tr>'+
   '</tbody></table><p>Text after the table.</p>',
  lookFor:["On a phone the message does not scroll sideways: the table shrinks to the screen width (columns get narrow and words wrap)","On desktop the table fills the 600 px column and does not overflow it","All eight columns, the header row, the merged cell and the nested two-cell table are shown with thin gray borders","Long words and the long address wrap inside their cells instead of widening the table","Caption \"Weekly schedule\" is shown"]},
].map(document=>Object.freeze({...document,lookFor:Object.freeze(document.lookFor)})));

export const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");

/** The admitted image binding the corpus uses: the image's own digest, generation 1. */
export function imageAsset(bytes){return `sha256:${sha256(bytes)}`;}
export function substituteImages(source,images){
 return source.replace(/IMG:([a-z]+)/gu,(_,id)=>{const image=images.find(entry=>entry.id===id);if(!image)throw new Error(`Unknown corpus image ${id}`);return `${imagePlaceholderBase}${image.file}`;});
}
/** Replace only the exporter's exact `src="<placeholder>"` attributes; returns the rewritten HTML and the images used. */
export function rewriteImageSources(html,images,target){
 const used=[];
 const out=html.replace(/ src="(https:\/\/images\.example\.com\/breditor-email-corpus\/([a-z]+\.(?:png|gif)))"/gu,(_,url,file)=>{
  const image=images.find(entry=>entry.file===file);if(!image)throw new Error(`Unexpected image ${url}`);
  if(!used.includes(image))used.push(image);
  return ` src="${target(image)}"`;
 });
 if(out.includes(imagePlaceholderBase))throw new Error("An image placeholder survived the rewrite");
 return {html:out,used};
}
export const contentId=image=>`${image.id}@corpus.example.com`;

const wrap76=text=>text.replace(/.{1,76}/gu,line=>`${line}\r\n`);
const encodeHeader=value=>/^[\x20-\x7e]*$/u.test(value)?value:`=?UTF-8?B?${Buffer.from(value,"utf8").toString("base64")}?=`;
/**
 * One RFC 5322 / MIME message: multipart/alternative (text/plain, multipart/related (text/html, inline images)).
 * Deterministic boundaries and Message-ID derived from the document id. CRLF line endings.
 */
export function buildEml({id,subject,html,text,images}){
 const boundary=kind=>`=_breditor_${kind}_${sha256(id).slice(0,16)}`;
 const lines=[
  `From: ${corpusFrom}`,`To: ${corpusTo}`,`Subject: ${encodeHeader(subject)}`,`Date: ${corpusDate}`,
  `Message-ID: <${id}@corpus.example.com>`,"MIME-Version: 1.0",`Content-Type: multipart/alternative; boundary="${boundary("alt")}"`,"",
  `--${boundary("alt")}`,"Content-Type: text/plain; charset=utf-8","Content-Transfer-Encoding: base64","",wrap76(Buffer.from(text,"utf8").toString("base64")).trimEnd(),
  `--${boundary("alt")}`];
 if(images.length){
  lines.push(`Content-Type: multipart/related; boundary="${boundary("rel")}"; type="text/html"`,"",`--${boundary("rel")}`);
 }
 lines.push("Content-Type: text/html; charset=utf-8","Content-Transfer-Encoding: base64","",wrap76(Buffer.from(html,"utf8").toString("base64")).trimEnd());
 for(const image of images){
  lines.push(`--${boundary("rel")}`,`Content-Type: ${image.mime}; name="${image.file}"`,"Content-Transfer-Encoding: base64",
   `Content-ID: <${contentId(image)}>`,`Content-Disposition: inline; filename="${image.file}"`,"",wrap76(Buffer.from(image.bytes).toString("base64")).trimEnd());
 }
 if(images.length)lines.push(`--${boundary("rel")}--`);
 lines.push(`--${boundary("alt")}--`,"");
 return lines.join("\r\n");
}

// ---------------------------------------------------------------- results template and record

const resultValues=new Set(["pass","fail","n/a"]);
/** The Markdown results sheet for one corpus. The owner fills the `result` and `notes` cells only. */
export function resultsTemplate(manifestSha256="<filled in by scripts/build-email-client-corpus.mjs>"){
 const rows=[];
 rows.push("# Email client results","",
  "Fill in every `result` cell with `pass`, `fail` or `n/a`. `fail` and `n/a` need a note. `n/a` is only",
  "allowed for clients marked optional or waived. Outlook (web, desktop and classic) is waived for V1 by",
  "owner decision 2026-12-23; check it only if convenient. Keep the table structure; the parser reads it.","",
  `Corpus manifest: sha256:${manifestSha256}`,"Checked by:","Date:","",
  "## Clients","","| client | required | version (app and OS) | how opened |","|---|---|---|---|");
 for(const client of emailClients)rows.push(`| ${client.id} | ${client.required?"yes":client.waived?"waived":"optional"} |  |  |`);
 rows.push("","`how opened`: `eml-open` (double-clicked the .eml), `imap-copy` (copied the .eml into a mailbox), or `sent-to-self`.","",
  "## Results","","| client | document | result | notes |","|---|---|---|---|");
 for(const client of emailClients)for(const document of corpusDocuments)rows.push(`| ${client.id} | ${document.id} |  |  |`);
 rows.push("");
 return rows.join("\n");
}
function tableRows(markdown,heading){
 const start=markdown.indexOf(`\n## ${heading}\n`);
 if(start<0)throw new Error(`Missing "## ${heading}" section`);
 const rows=[];
 for(const line of markdown.slice(start).split("\n").slice(2)){
  if(line.startsWith("## "))break;
  if(!line.trim().startsWith("|"))continue;
  const cells=line.trim().replace(/^\||\|$/gu,"").split("|").map(cell=>cell.trim());
  if(cells.every(cell=>/^-*$/u.test(cell)))continue;
  rows.push(cells);
 }
 return rows.slice(1);
}
/**
 * Parse a filled results sheet into a qualification record. `manifest` is the corpus manifest the
 * owner viewed; its SHA-256 must match the sheet. Verdict: `qualified` when every required client
 * passes every document, `failed` when any cell fails, `incomplete` otherwise.
 */
export function parseResults(markdown,{manifestSha256,manifest}){
 const problems=[];
 const declared=/^Corpus manifest:\s*sha256:([0-9a-f]{64})\s*$/mu.exec(markdown)?.[1];
 if(declared!==manifestSha256)problems.push(`The sheet names corpus manifest ${declared??"(none)"}, not ${manifestSha256}`);
 const field=name=>new RegExp(`^${name}:[ \\t]*(.*)$`,"mu").exec(markdown)?.[1]?.trim()??"";
 const clients=[];
 for(const [id,required,version,method] of tableRows(markdown,"Clients")){
  const known=emailClients.find(client=>client.id===id);
  if(!known){problems.push(`Unknown client ${id}`);continue;}
  clients.push({id,required:known.required,version:version??"",method:method??""});
 }
 const results=[];
 const seen=new Set();
 for(const [client,document,result="",notes=""] of tableRows(markdown,"Results")){
  const key=`${client}/${document}`;
  if(seen.has(key)){problems.push(`Duplicate row ${key}`);continue;}
  seen.add(key);
  const knownClient=emailClients.find(entry=>entry.id===client),knownDocument=corpusDocuments.some(entry=>entry.id===document);
  if(!knownClient||!knownDocument){problems.push(`Unknown row ${key}`);continue;}
  const value=result.toLowerCase();
  if(value&&!resultValues.has(value)){problems.push(`${key}: result must be pass, fail or n/a, not ${JSON.stringify(result)}`);continue;}
  if((value==="fail"||value==="n/a")&&!notes)problems.push(`${key}: ${value} needs a note`);
  if(value==="n/a"&&knownClient.required)problems.push(`${key}: n/a is not allowed for a required client`);
  results.push({client,document,result:value||"pending",...(notes?{notes}:{})});
 }
 for(const client of emailClients)for(const document of corpusDocuments)if(!seen.has(`${client.id}/${document.id}`))problems.push(`Missing row ${client.id}/${document.id}`);
 for(const client of clients){
  const checked=results.some(row=>row.client===client.id&&(row.result==="pass"||row.result==="fail"));
  if(checked&&!client.version)problems.push(`${client.id}: record the app and OS version`);
  if(checked&&!["eml-open","imap-copy","sent-to-self"].includes(client.method))problems.push(`${client.id}: how opened must be eml-open, imap-copy or sent-to-self`);
 }
 const count=value=>results.filter(row=>row.result===value).length;
 const summary={pass:count("pass"),fail:count("fail"),na:count("n/a"),pending:count("pending")};
 const requiredComplete=emailClients.filter(client=>client.required).every(client=>corpusDocuments.every(document=>results.some(row=>row.client===client.id&&row.document===document.id&&row.result==="pass")));
 const verdict=problems.length?"invalid":summary.fail?"failed":requiredComplete&&summary.pending===0?"qualified":"incomplete";
 return {format:qualificationFormat,formatVersion:1,corpus:{manifestSha256,...(manifest?.build?{build:manifest.build}:{})},
  checkedBy:field("Checked by"),date:field("Date"),clients,results,summary,verdict,problems};
}
