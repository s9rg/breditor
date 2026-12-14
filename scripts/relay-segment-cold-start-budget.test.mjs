import assert from 'node:assert/strict';
import test from 'node:test';
import {assertColdStartReferenceHost, evaluateColdStartBudget} from './fixtures/relay-segment-cold-start-memory.mjs';

const referenceHost = {platform: 'darwin', arch: 'arm64', cpu: 'Apple M1 Pro'};
const sample = overrides => ({walFiles: 129, listeningMs: 250, exactWalReplay: true,
  exactHistoriesAndReceipts: true, replayedWithoutSubmissions: true, ...overrides});
const reports = (source, installed) => ({source: {coldStartMemory: source}, installed: {coldStartMemory: installed}});

test('the V1 reference check requires native macOS on Apple M1 Pro', () => {
  assert.doesNotThrow(() => assertColdStartReferenceHost(referenceHost));
  for (const override of [{arch: 'x64'}, {cpu: 'Apple M1 Max'}, {cpu: undefined}, {platform: 'linux'}]) {
    assert.throws(() => assertColdStartReferenceHost({...referenceHost, ...override}), /requires native macOS on Apple M1 Pro/);
  }
});

test('both cold-start receipts must meet the inclusive budget with the exact WAL count', () => {
  assert.deepEqual(evaluateColdStartBudget(reports(sample(), sample())), {
    walFiles: 129, maxListeningMs: 250, passed: true, failures: [],
  });
  const overBudget = evaluateColdStartBudget(reports(sample({listeningMs: 250.001}), sample({walFiles: 128})));
  assert.equal(overBudget.passed, false);
  assert.deepEqual(overBudget.failures, [
    'source cold start took 250.001 ms, expected a positive duration up to 250 ms',
    'installed cold-start fixture had 128 WAL files, expected 129',
  ]);
});

test('missing receipts, malformed timings, and incomplete replays fail the budget check', () => {
  for (const listeningMs of [0, -1, NaN, Infinity, '200']) {
    const result = evaluateColdStartBudget(reports(sample({listeningMs}), sample()));
    assert.equal(result.passed, false);
    assert.match(result.failures[0], /source cold start took/);
  }
  for (const flag of ['exactWalReplay', 'exactHistoriesAndReceipts', 'replayedWithoutSubmissions']) {
    const result = evaluateColdStartBudget(reports(undefined, sample({[flag]: false})));
    assert.equal(result.passed, false);
    assert.deepEqual(result.failures, ['source cold-start receipt is missing', 'installed cold start lacks exact replay evidence']);
  }
});
