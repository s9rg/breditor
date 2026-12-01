/** Bind the sealed-choice tests to the completed native fixture in this checkout. */
import assert from "node:assert/strict";
import {readFileSync, realpathSync} from "node:fs";
import {isAbsolute, join, relative, resolve} from "node:path";
import {fileEvidence, saveEvidence, sourceEvidence} from "./evidence.mjs";

export const sealedRestartChoicesStage = "script-contracts-cold-joint-activation";
export const sealedRestartChoicesTest = "scripts/sealed-joint-reassociation-choice.test.mjs";
export const sealedRestartChoicesReport = "target/sealed-restart-choices-fixture.json";
export const sealedRestartChoicesVariable = "BREDITOR_SEALED_RESTART_CHOICES_RECEIPT";

const format = "breditor/sealed-restart-choices-fixture";
const intent = "actual-joint-prepared-native-intent-evidence";

function fixtureFiles(root, directory) {
 const parts = directory.split(/[\\/]/u);
 assert.ok(!isAbsolute(directory) && parts[0] === "target" && !parts.includes(".."),
  "Sealed choices must come from a generated fixture in this checkout");
 // The consumer independently verifies each retained object against the native choice.
 return [
  "actual-joint-complete-independent-plan.json",
  "actual-joint-complete-continued-choice.json",
  join(intent,"choice.json"),
  join(intent,"graph.json"),
 ].map(name => fileEvidence(root,join(directory,name)));
}

function receiptPath(root) {
 const path = resolve(root,sealedRestartChoicesReport);
 assert.equal(process.env[sealedRestartChoicesVariable],path,"Unexpected sealed choices receipt path");
 return path;
}

export function retainSealedRestartChoices(root, directory) {
 if (process.env[sealedRestartChoicesVariable] === undefined) return;
 const selected = relative(realpathSync(root),realpathSync(directory));
 const files = fixtureFiles(root,selected);
 saveEvidence(receiptPath(root),{format,version:1,source:sourceEvidence(root),directory:selected,files});
}

export function sealedRestartChoicesDirectory(root) {
 if (process.env[sealedRestartChoicesVariable] === undefined) return process.env.BREDITOR_SEALED_RESTART_CHOICES;
 const receipt = JSON.parse(readFileSync(receiptPath(root),"utf8"));
 assert.equal(receipt.format,format);
 assert.equal(receipt.version,1);
 assert.deepEqual(receipt.source,sourceEvidence(root),"Sealed choices belong to another source");
 assert.deepEqual(receipt.files,fixtureFiles(root,receipt.directory),"Sealed choice fixture changed");
 return resolve(root,receipt.directory);
}
