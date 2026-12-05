/** Word paragraph styles for Breditor quotes that continue a list item at a specific w:ilvl. */
const prefix="BreditorListQuote";
export function listQuoteStyle(level:number){
  return {id:`${prefix}${level}`,name:`Breditor List Quote ${level+1}`,base:"Quote"};
}
export function listQuoteLevelOf(id:string|undefined):number|undefined {
  if(!id?.startsWith(prefix))return undefined;
  const level=id.slice(prefix.length);
  return /^[0-8]$/.test(level)?Number(level):undefined;
}
