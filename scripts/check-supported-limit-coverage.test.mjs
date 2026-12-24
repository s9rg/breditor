import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {coverageProblems,limitRows,newestCoverageMap} from "./check-supported-limit-coverage.mjs";

const limits=`# Limits

| Code | Cause |
| --- | --- |
| \`x\` | not a limit table |

## Document

| Limit | Value | Where |
| --- | --- | --- |
| Nodes | 100,000 | load |
| Depth | 64 | load |

## Relay

| Limit | Supported | Hard bound |
| --- | --- | --- |
| Retained log | 200,000 | 262,144 |
`;
const documents={"docs/SUPPORTED_LIMITS.md":limits};
const record="docs/SUPPORTED_LIMITS.md";
const browser=result=>Object.fromEntries(["chromium","firefox","webkit"].map(engine=>[engine,{record,result}]));
const source=(section,limit)=>({document:"docs/SUPPORTED_LIMITS.md",section,limit});
function map(rows,withoutRecord){return {format:"breditor/supported-limit-coverage",formatVersion:2,limits:rows,withoutRecord};}

test("limit rows come only from tables whose first header is Limit, keyed by section",()=>{
 assert.deepEqual(limitRows(limits,"docs/SUPPORTED_LIMITS.md"),[source("Document","Nodes"),source("Document","Depth"),source("Relay","Retained log")]);
});

test("a complete map passes and lists the rows without a record",()=>{
 const complete=map([
  {limit:"Nodes",kind:"browser",sources:[source("Document","Nodes"),source("Document","Depth")],records:browser("passed")},
  {limit:"Retained log",kind:"native",sources:[source("Relay","Retained log")],records:{native:null},gap:"No workload"},
 ],["Retained log"]);
 assert.deepEqual(coverageProblems(complete,{documents}),[]);
});

test("missing, duplicate and unknown limits, missing records and a stale gap list are reported",()=>{
 const broken=map([
  {limit:"Nodes",kind:"browser",sources:[source("Document","Nodes")],records:{...browser("passed"),webkit:null}},
  {limit:"Nodes again",kind:"browser",sources:[source("Document","Nodes"),source("Document","Width")],records:browser("passed")},
  {limit:"Elsewhere",kind:"native",sources:[source("Relay","Retained log")],records:{native:{record:"docs/missing.json",result:"passed"}}},
 ],[]);
 assert.deepEqual(coverageProblems(broken,{documents}),[
  "limits[0] (Nodes) lacks a record but states no gap",
  "docs/SUPPORTED_LIMITS.md | Document | Nodes is mapped twice (limits[0] (Nodes) and limits[1] (Nodes again))",
  "limits[1] (Nodes again) cites docs/SUPPORTED_LIMITS.md | Document | Width, which is not a limit row",
  "limits[2] (Elsewhere) native cites missing docs/missing.json",
  "docs/SUPPORTED_LIMITS.md | Document | Depth is not in the coverage map",
  'withoutRecord must list exactly ["Nodes"], found []',
 ]);
});

test("the newest repository map covers both limit documents",()=>{
 const path=newestCoverageMap();
 assert.deepEqual(coverageProblems(JSON.parse(readFileSync(new URL(`../${path}`,import.meta.url),"utf8"))),[]);
});
