/**
 * Check the supported-limit coverage map (docs/archive/qualification/*-supported-limit-coverage.json).
 *
 * The newest dated map must name every limit row of the limit tables in docs/SUPPORTED_LIMITS.md and
 * docs/SUPPORTED_HISTORY_LIMITS.md exactly once, every record it cites must exist, every row must either
 * carry a record for each engine it requires or state its gap, and the map's `withoutRecord` list must be
 * exactly the rows that lack a record. docs/SIZE_BUDGETS.md must link the newest map.
 *
 * Usage: node scripts/check-supported-limit-coverage.mjs [--list-gaps]
 */
import {existsSync,readdirSync,readFileSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const repository=resolve(dirname(fileURLToPath(import.meta.url)),"..");
export const coverageDirectory="docs/archive/qualification";
export const limitDocuments=Object.freeze(["docs/SUPPORTED_LIMITS.md","docs/SUPPORTED_HISTORY_LIMITS.md"]);
/** Which record keys a row of each kind needs. */
export const requiredRecords=Object.freeze({
 browser:Object.freeze(["chromium","firefox","webkit"]),
 native:Object.freeze(["native"]),
 node:Object.freeze(["node"]),
});

/** Every row of every Markdown table whose first header cell is "Limit", keyed by its `## ` section. */
export function limitRows(markdown,document){
 const rows=[];
 let section=null,header=null;
 for(const line of markdown.split("\n")){
  if(line.startsWith("## "))section=line.slice(3).trim();
  if(!line.startsWith("|")){header=null;continue;}
  const cells=line.slice(1,line.endsWith("|")?-1:undefined).split("|").map(cell=>cell.trim());
  if(header===null){header=cells;continue;}
  if(cells.every(cell=>/^:?-{3,}:?$/u.test(cell)))continue;
  if(header[0]==="Limit")rows.push({document,section,limit:cells[0]});
 }
 return rows;
}

/** The newest dated coverage map in `directory`. */
export function newestCoverageMap(root=repository){
 const names=readdirSync(join(root,coverageDirectory)).filter(name=>/^\d{4}-\d{2}-\d{2}-supported-limit-coverage\.json$/u.test(name)).sort();
 if(!names.length)throw Error("No supported-limit coverage map");
 return `${coverageDirectory}/${names.at(-1)}`;
}

const key=({document,section,limit})=>`${document} | ${section} | ${limit}`;

/** Problems with `map` against the limit documents; an empty list means the map is complete and current. */
export function coverageProblems(map,{root=repository,documents=Object.fromEntries(limitDocuments.map(path=>[path,readFileSync(join(root,path),"utf8")]))}={}){
 const problems=[];
 if(map.format!=="breditor/supported-limit-coverage"||map.formatVersion!==2)problems.push("Expected breditor/supported-limit-coverage format version 2");
 const expected=new Map(Object.entries(documents).flatMap(([path,markdown])=>limitRows(markdown,path)).map(row=>[key(row),row]));
 const seen=new Map(),withoutRecord=[];
 for(const [index,row] of (map.limits??[]).entries()){
  const name=`limits[${index}] (${row.limit})`;
  if(!Array.isArray(row.sources)||!row.sources.length)problems.push(`${name} names no source limit row`);
  for(const source of row.sources??[]){
   const id=key(source);
   if(!expected.has(id))problems.push(`${name} cites ${id}, which is not a limit row`);
   if(seen.has(id))problems.push(`${id} is mapped twice (${seen.get(id)} and ${name})`);
   seen.set(id,name);
  }
  const required=requiredRecords[row.kind];
  if(!required){problems.push(`${name} has unknown kind ${row.kind}`);continue;}
  const records=row.records??{};
  let missing=false;
  for(const engine of required){
   const entry=records[engine];
   if(entry===null||entry===undefined){missing=true;continue;}
   if(typeof entry.result!=="string"||!entry.result)problems.push(`${name} ${engine} has no result`);
   for(const path of [entry.record,...(entry.earlier??[])].filter(Boolean)){
    if(!existsSync(join(root,path)))problems.push(`${name} ${engine} cites missing ${path}`);
   }
   if(!entry.record&&!entry.test)problems.push(`${name} ${engine} cites neither a record nor a test`);
   if(entry.test&&!existsSync(join(root,entry.test)))problems.push(`${name} ${engine} cites missing ${entry.test}`);
  }
  if(missing)withoutRecord.push(row.limit);
  if(missing&&!row.gap)problems.push(`${name} lacks a record but states no gap`);
 }
 for(const id of expected.keys())if(!seen.has(id))problems.push(`${id} is not in the coverage map`);
 const listed=map.withoutRecord??[];
 if(JSON.stringify(listed)!==JSON.stringify(withoutRecord)){
  problems.push(`withoutRecord must list exactly ${JSON.stringify(withoutRecord)}, found ${JSON.stringify(listed)}`);
 }
 return problems;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2);
 if(args.length>1||(args.length===1&&args[0]!=="--list-gaps")){
  console.error("Usage: node scripts/check-supported-limit-coverage.mjs [--list-gaps]");
  process.exit(2);
 }
 const path=newestCoverageMap(),map=JSON.parse(readFileSync(join(repository,path),"utf8"));
 const problems=coverageProblems(map);
 const budgets=readFileSync(join(repository,"docs/SIZE_BUDGETS.md"),"utf8");
 if(!budgets.includes(path.replace(/^docs\//u,"")))problems.push(`docs/SIZE_BUDGETS.md does not link ${path}`);
 if(problems.length){
  for(const problem of problems)console.error(problem);
  process.exit(1);
 }
 console.log(`${path}: ${map.limits.length} rows cover every supported limit; ${map.withoutRecord.length} without a record`);
 if(args[0]==="--list-gaps")for(const limit of map.withoutRecord)console.log(`- ${limit}`);
}
