import {describe,it,expect} from "vitest";
import {parse,serialize,type DefaultTreeAdapterTypes,type ParserError} from "parse5";
import {parseLinearAttributes} from "../src/html_tree.js";
/**
 * Guards a parse5 upgrade: `parseLinearAttributes` replaces a private tokenizer method, so it must
 * produce exactly what stock `parse5.parse` produces (tree, attribute order, attribute source
 * locations and parse errors) on every attribute shape, duplicates included.
 */
const corpus=[
  '<p a="1" a="2">x</p>',
  '<p A="1" a="2" b c=3 b=4>x</p>',
  '<a href="https://example.org/" href="https://example.com/">x</a>',
  "<p a=1 a=1 a=1 a=1>x</p><p a=1>y</p>",
  '<b title="t" title="u"><p>reopened</b>again',
  '<html lang="en" lang="fr"><body class="a" class="b"><html dir="rtl" lang="de"><body id="x" class="c"><p>y',
  '<svg viewBox="0 0 1 1" viewbox="1" xlink:href="a" xlink:href="b"><path d="M0" d="M1"/></svg>',
  '<math definitionURL="a" definitionurl="b"></math>',
  '<input type="hidden" type="text"><table><input type="hidden" type="x"></table>',
  '<p a="unterminated>x</p>',
  "<p a='1' a=\"2\" a=3 a>x</p>",
  "<p a\u0000b=1 a\u0000b=2>x</p>",
  '<p data-é="1" data-é="2" DATA-É="3">x</p>',
  '<p =a =b>x</p>',
  '<p a/b=1 a/b=2 /a /a>x</p>',
  '<template><p a=1 a=2></p></template>',
  '<p a=1 a=2 />',
  '</p a=1 a=2>',
  "<p "+Array.from({length:300},(_,i)=>`n${i%97}=${i}`).join(" ")+">x</p>",
];
function attributeLocations(n:DefaultTreeAdapterTypes.Node,out:unknown[]=[]):unknown[]{
  if("attrs" in n)out.push([n.nodeName,n.attrs,n.sourceCodeLocation?.attrs??null]);
  if("childNodes" in n)for(const c of n.childNodes)attributeLocations(c,out);
  if("content" in n&&n.content)attributeLocations(n.content as DefaultTreeAdapterTypes.Node,out);
  return out;
}
function run(parser:typeof parse,source:string){
  const errors:Pick<ParserError,"code"|"startOffset"|"endOffset">[]=[];
  const document=parser(source,{scriptingEnabled:false,onParseError:e=>{errors.push({code:e.code,startOffset:e.startOffset,endOffset:e.endOffset});}});
  return {html:serialize(document),attributes:attributeLocations(document),errors};
}
describe("parseLinearAttributes matches stock parse5",()=>{
  for(const source of corpus)it(JSON.stringify(source.slice(0,60)),()=>{
    const stock=run(parse,source),linear=run(parseLinearAttributes as typeof parse,source);
    expect(linear).toEqual(stock);
  });
  it("covers duplicate-attribute errors",()=>{
    expect(corpus.filter(s=>run(parse,s).errors.some(e=>e.code==="duplicate-attribute")).length).toBeGreaterThan(10);
  });
});
