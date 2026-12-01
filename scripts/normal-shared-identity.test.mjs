/** Verify the selected normal application Wasm identity. */
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,readdirSync} from 'node:fs';import {createHash} from 'node:crypto';import {join} from 'node:path';
import {NORMAL_SHARED_WASM_SHA256} from './fixtures/native-runtime/normal-shared-identity.mjs';
import {historicalSharedWasmSha256} from './fixtures/native-runtime/shared-runtime-receipt.mjs';
test('the exact normal application runtime matches the single pinned golden identity',()=>{assert.match(NORMAL_SHARED_WASM_SHA256,/^[a-f0-9]{64}$/);assert.equal(createHash('sha256').update(readFileSync(new URL('../target/promoted-shared-web/breditor_shared_bg.wasm',import.meta.url))).digest('hex'),NORMAL_SHARED_WASM_SHA256);});
test('current normal-runtime bytes use the build receipt instead of a script literal',()=>{
 const identity=readFileSync(new URL('./fixtures/native-runtime/normal-shared-identity.mjs',import.meta.url),'utf8');
 assert.ok(!identity.includes(historicalSharedWasmSha256),'The identity reader must import the historical fallback');
 // Some standalone historical qualification scripts intentionally pin the old snapshot.
 if(NORMAL_SHARED_WASM_SHA256===historicalSharedWasmSha256)return;
 const scripts=readdirSync(new URL('./',import.meta.url),{recursive:true,withFileTypes:true});
 const embedded=scripts.filter(entry=>entry.isFile()&&/\.(?:[cm]?[jt]s|json)$/u.test(entry.name))
  .map(entry=>join(entry.parentPath,entry.name))
  .filter(path=>readFileSync(path,'utf8').includes(NORMAL_SHARED_WASM_SHA256));
 assert.deepEqual(embedded,[]);
});
