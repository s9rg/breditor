/** The publication-state evidence check refuses partial or skipped Native matrices. */
import test from 'node:test';import assert from 'node:assert/strict';
import {publicationStateCount,checkPublicationStateEvidence} from './publication-state-plan.mjs';
test('fixed complete Native matrix refuses partial or skipped evidence',()=>{
 const n=publicationStateCount,log=`# tests ${n}\n# pass ${n}\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n`;
 assert.doesNotThrow(()=>checkPublicationStateEvidence(log));
 for(const input of [log.replace(`pass ${n}`,`pass ${n-1}`),log.replace('skipped 0','skipped 1'),log.replace('cancelled 0','cancelled 1'),log.replace('fail 0','fail 1')])
  assert.throws(()=>checkPublicationStateEvidence(input));
});
