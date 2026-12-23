#!/usr/bin/env node
/**
 * Turn a filled email-client results sheet into a qualification record (docs/EMAIL_CLIENT_QUALIFICATION.md).
 *
 *   node scripts/record-email-client-results.mjs [target/email-corpus/RESULTS.md] [--corpus target/email-corpus] [--out <corpus>/qualification.json]
 *
 * Exit codes: 0 qualified, 1 a check failed, 2 the sheet is invalid, 3 incomplete.
 */
import {readFileSync,writeFileSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseResults,sha256} from "./email-client-corpus.mjs";

const repository=resolve(dirname(fileURLToPath(import.meta.url)),"..");
export function main(argv,log=console.log){
 let sheet,corpus=resolve(repository,"target/email-corpus"),out;
 for(let index=0;index<argv.length;index++){
  if(argv[index]==="--corpus")corpus=resolve(argv[++index]??"");
  else if(argv[index]==="--out")out=resolve(argv[++index]??"");
  else if(sheet===undefined)sheet=resolve(argv[index]);
  else throw new Error(`Unknown argument ${JSON.stringify(argv[index])}`);
 }
 sheet??=resolve(corpus,"RESULTS.md");out??=resolve(corpus,"qualification.json");
 const manifestText=readFileSync(resolve(corpus,"manifest.json"));
 const record=parseResults(readFileSync(sheet,"utf8"),{manifestSha256:sha256(manifestText),manifest:JSON.parse(manifestText.toString("utf8"))});
 writeFileSync(out,JSON.stringify(record,null,1)+"\n");
 log(`Verdict: ${record.verdict} (pass ${record.summary.pass}, fail ${record.summary.fail}, n/a ${record.summary.na}, pending ${record.summary.pending})`);
 for(const problem of record.problems)log(`  problem: ${problem}`);
 for(const row of record.results.filter(entry=>entry.result==="fail"))log(`  FAIL ${row.client} ${row.document}: ${row.notes}`);
 log(`Record: ${out}`);
 return {qualified:0,failed:1,invalid:2,incomplete:3}[record.verdict];
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{process.exitCode=main(process.argv.slice(2));}catch(error){console.error(error instanceof Error?error.message:error);process.exitCode=2;}
}
