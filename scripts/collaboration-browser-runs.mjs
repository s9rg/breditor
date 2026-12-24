/** Cover Chromium and Firefox in one complete run each, then every WebKit file once in a fresh process.
 * Each engine runs separately so each gets the config's 8-minute global timeout: alone they take about 1.5
 * (Chromium) and 3.5 (Firefox) minutes, but on a loaded host the combined run hit the timeout with 40 Firefox
 * cases left. */
export function collaborationBrowserRuns(specs){
 if(!Array.isArray(specs)||specs.length===0||new Set(specs).size!==specs.length||specs.some(spec=>typeof spec!=="string"||!/^[-a-z0-9]+\.spec\.mjs$/.test(spec)))throw Error("Expected an explicit unique collaboration spec allowlist");
 return[{projects:["chromium"],specs:[]},{projects:["firefox"],specs:[]},...specs.map(spec=>({projects:["webkit"],specs:[spec]}))];
}
