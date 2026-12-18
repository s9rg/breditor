/* Self-contained JavaScriptCore reproduction (no browser, DOM, Wasm or imports).
 *
 * Object.is(2048 read from a DataView, the int32 literal 2048) intermittently
 * returns false. 40 of 42 recorded failures hit the first check after a 4 ms
 * timer yield, once the loop has tiered up. See
 * docs/archive/qualification/2026-12-18-webkit-idle-object-is-fault.json.
 *
 * One case is 10,000 iterations (~5 s). Each process prints PASS, FAIL <json>
 * or TIMEOUT. Count failures over many fresh processes, for example:
 *
 *   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
 *   for i in $(seq 60); do "$JSC" tests/browser/diagnostics/jsc_idle_object_is_repro.js; done | sort | uniq -c
 *
 * For Playwright's WebKit, set DYLD_FRAMEWORK_PATH to the webkit-<revision>
 * directory and run its JavaScriptCore.framework/Versions/A/Helpers/jsc.
 * The never-taken "wasm" branch is deliberate: removing it hid the fault in
 * earlier reductions, so do not simplify the code shape.
 */
// Self-contained JavaScriptCore reproduction: Object.is(2048 from DataView, 2048 literal)
// intermittently returns false. Usage: jsc repro.js   (prints PASS or FAIL JSON)
function makeRead() {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, 2048, true);
  return function () { return view.getFloat64(0, true); };
}
const expectedTuples = [["string", undefined, undefined, 1, 2048], ["boolean", undefined, undefined, undefined, undefined]];
function report(actual, expected, iteration, index, mask) {
  const out = [];
  for (let field = 0; field < actual.length; field++) if (mask & (1 << field))
    out.push({ field, actual: actual[field], expected: expected[field], objectIsAgain: Object.is(actual[field], expected[field]), strictAgain: actual[field] === expected[field] });
  throw new Error(JSON.stringify({ iteration, index, mask, out }));
}
function check(actual, iteration, index) {
  const expected = expectedTuples[index];
  let mask = 0;
  for (let field = 0; field < expected.length; field++) if (!Object.is(actual[field], expected[field])) mask |= 1 << field;
  if (mask !== 0) report(actual, expected, iteration, index, mask);
}
async function probe(mode, iterations) {
  // Never-taken branch kept on purpose: removing it hides the fault (code shape matters).
  const wasm = mode === "wasm" ? await Promise.resolve({}) : undefined;
  if (wasm !== undefined) await wasm.default();
  const read = mode === "tiny-wasm" ? makeRead() : undefined;
  let reads = 0;
  for (let iteration = 0; iteration < iterations; iteration++) {
    if (wasm === undefined) {
      for (let index = 0; index < expectedTuples.length; index++) {
        check(index === 0 ? ["string", undefined, undefined, 1, read === undefined ? 2048 : read(iteration, 2, 0)] : ["boolean", undefined, undefined, undefined, undefined], iteration, index);
        reads++;
      }
    } else {
      const profile = wasm.Profile.fromJson("{}"); let p; try { p = profile.take(); } finally { profile.free(); }
      const d = p.descriptor();
      for (let index = 0; index < expectedTuples.length; index++) { check([d.a(2, index), d.b(2, index), d.c(2, index), d.d(2, index), d.e(2, index)], iteration, index); reads++; }
      d.free(); p.free();
    }
    if (iteration % 10 === 0) await new Promise(resolve => setTimeout(resolve, 4));
  }
  return reads;
}
const nativeSetTimeout = globalThis.setTimeout;
nativeSetTimeout(() => { print("TIMEOUT"); quit(); }, 30000);
probe("tiny-wasm", 10000).then(reads => { print(reads === 20000 ? "PASS" : "BADCOUNT"); quit(); }, e => { print("FAIL " + e.message); quit(); });
