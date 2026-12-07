import assert from "node:assert/strict";
import test from "node:test";
import {validateDefaultSizeReport} from "./record-default-size-budgets.mjs";

test("evidence preserves budget failures and rejects malformed or misleading results",()=>{
 const report={format:"breditor/default-size-budgets",formatVersion:1,passed:false,
  budgets:[{label:"test artifact",actual:101,maximum:100,remaining:-1,passed:false}]};
 assert.equal(validateDefaultSizeReport(report,1),report);
 assert.throws(()=>validateDefaultSizeReport(report,0));
 assert.throws(()=>validateDefaultSizeReport({...report,passed:true},0));
 report.budgets[0].remaining=1;
 assert.throws(()=>validateDefaultSizeReport(report,1));
});
