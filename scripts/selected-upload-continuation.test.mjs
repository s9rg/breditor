/** Actual admitted whole upload files. No synthetic receipt is authenticated. */
import test from 'node:test';import assert from 'node:assert/strict';
import {RichAssetStore,defaultAssetLimits} from '@breditor/experimental-rich-content';
import {verifySelectedUploadContinuation as verify} from '../packages/breditor-collaboration/dist/physical_room_asset_successor/asset_continuation.js';
import {environment} from './fixtures/room-participant-inventory/environment.mjs';
import {pixel,pixelAsset,secondPixel} from './fixtures/review-assets/pixels.mjs';
test('a later baseline retains newly earned uploaded receipts, not only initial selected pending state',async()=>{const reset=environment();let store,other;try{store=await RichAssetStore.open('later-receipt');await store.ingest(new Blob([pixel],{type:'image/png'}));const pending=await store.exportBackup();await store.flush(async()=> 'first-earned-receipt');const uploaded=await store.exportBackup();await verify(pending,uploaded,defaultAssetLimits,()=>{});await assert.rejects(verify(uploaded,pending,defaultAssetLimits,()=>{}));other=await RichAssetStore.open('changed-receipt');await other.ingest(new Blob([pixel],{type:'image/png'}));await other.flush(async()=> 'different-receipt');await assert.rejects(verify(uploaded,await other.exportBackup(),defaultAssetLimits,()=>{}));}finally{other?.close();store?.close();reset();}});
test('later cuts may add actual retained bytes and advance cancellation/retry epochs',async()=>{const reset=environment();let store;try{store=await RichAssetStore.open('queue-progress');await store.ingest(new Blob([pixel],{type:'image/png'}));await store.cancel(pixelAsset);const cancelled=await store.exportBackup();await store.retry(pixelAsset);await store.ingest(new Blob([secondPixel],{type:'image/png'}));await verify(cancelled,await store.exportBackup(),defaultAssetLimits,()=>{});await assert.rejects(verify(await store.exportBackup(),cancelled,defaultAssetLimits,()=>{}));}finally{store?.close();reset();}});
test('the same retained cut requires complete reads and fresh authority', async () => {
  const reset = environment();
  const arrayBuffer = Blob.prototype.arrayBuffer;
  const createObjectURL = URL.createObjectURL;
  const revokeObjectURL = URL.revokeObjectURL;
  const decoding = new Map();
  const compared = new WeakSet();
  let store;
  try {
    store = await RichAssetStore.open('queue-short-read');
    await store.ingest(new Blob([pixel], {type: 'image/png'}));
    const file = await store.exportBackup();
    await verify(file, file, defaultAssetLimits, () => {});
    const revoked = Error('fresh scope revoked');
    await assert.rejects(verify(file, file, defaultAssetLimits, () => { throw revoked; }), value => value === revoked);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(verify(file, file, defaultAssetLimits, () => {}, controller.signal));

    // Mark each verified raster after decoding so only the continuation reads see the fault.
    URL.createObjectURL = function(blob) {
      const url = createObjectURL.call(this, blob);
      decoding.set(url, blob);
      return url;
    };
    URL.revokeObjectURL = function(url) {
      const blob = decoding.get(url);
      if (blob) {
        compared.add(blob);
        decoding.delete(url);
      }
      return revokeObjectURL.call(this, url);
    };
    for (const count of [0, pixel.length - 1, pixel.length + 1]) {
      let reads = 0;
      Blob.prototype.arrayBuffer = function() {
        if (!compared.has(this)) return arrayBuffer.call(this);
        reads++;
        return Promise.resolve(new ArrayBuffer(count));
      };
      await assert.rejects(verify(file, file, defaultAssetLimits, () => {}), {code: 'asset_adoption_diverged'});
      assert.equal(reads, 2);
    }
    assert.equal(decoding.size, 0);
  } finally {
    Blob.prototype.arrayBuffer = arrayBuffer;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    store?.close();
    reset();
  }
});
