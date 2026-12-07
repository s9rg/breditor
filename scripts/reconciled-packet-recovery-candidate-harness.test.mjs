/** Selected reconciled-packet Native checks accept only evidence from their named path. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {checkReconciledPacketEvidence} from './reconciled-packet-recovery-evidence.mjs';
test('selected Native checks require evidence from their named path',()=>{
 const compatibility='# LAZY_VERSION_RECONCILIATION_NATIVE {"currentKind":"checked","originalKind":"pending","cacheCalls":0,"forbiddenBodyDownloads":0}\n';
 assert.doesNotThrow(()=>checkReconciledPacketEvidence(compatibility,'compatibility'));
 assert.throws(()=>checkReconciledPacketEvidence(compatibility,'checked'));
 assert.throws(()=>checkReconciledPacketEvidence('', 'availability'));
 assert.throws(()=>checkReconciledPacketEvidence(compatibility,'contracts'));
});
