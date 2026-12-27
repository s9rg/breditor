import assert from "node:assert/strict";
import {test} from "node:test";
import {browserBlockedPorts,checkPort,defaultPorts} from "./rc-device-check.mjs";

test("the default ports are ones a phone's browser will open",()=>{
 assert.equal(browserBlockedPorts.has(defaultPorts.secure),false);
 assert.equal(browserBlockedPorts.has(defaultPorts.local),false);
 assert.equal(checkPort("port",String(defaultPorts.secure)),defaultPorts.secure);
});

test("a blocked or malformed port is refused before anything listens",()=>{
 // 4190 was the old default: iOS Safari showed a blank page for it.
 assert.throws(()=>checkPort("port","4190"),/blocked-port list/);
 assert.throws(()=>checkPort("local-port","6000"),/--local-port 6000/);
 assert.throws(()=>checkPort("port","0"),/1 to 65535/);
 assert.throws(()=>checkPort("port","70000"),/1 to 65535/);
 assert.throws(()=>checkPort("port","abc"),/1 to 65535/);
});
