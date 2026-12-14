// Test lifecycle only. The Rust binary owns actual account/lease/admission/durability authority.
import {spawn, execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdir, mkdtemp, readFile, writeFile, rm, unlink} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const binary = process.env.BREDITOR_BROWSER_RELAY_EXE ??
  resolve(root, "target/relay-native/debug/breditor-collab-relay");
const execute = promisify(execFile);

export async function createRelay({configuration, input, origin,richLanguage=1,standardInline=false,assetRetention=false,additionalPrincipals=[],executable=binary,writerTransport}) {
  if(![1,2,3,6].includes(richLanguage))throw Error("Expected an explicit relay test language");
  if(writerTransport!==undefined&&writerTransport!=="atomic-v2")throw Error("Unsupported relay test writer transport");
  const documentApi=writerTransport==="atomic-v2";
  const accounts = ["owner", "alice", "bob", "reader", "ungranted", ...additionalPrincipals];
  if(new Set(accounts).size!==accounts.length)throw Error("Duplicate relay test principal");
  const tokens = Object.fromEntries(accounts.map((principal,i)=>[principal,
    i<5?String(i+1).repeat(64):createHash("sha256").update(`fixture:${principal}`).digest("hex"),
  ]));
  const directory = await mkdtemp(join(tmpdir(), "breditor-network-relay-"));
  const rooms=join(directory,"rooms"), api=join(directory,"api.json");
  const log = join(documentApi?rooms:directory, "room.log"), profile = join(directory, "profile.json"), document = join(directory, "document.json"), auth = join(directory, "auth.json");
  await writeFile(profile, configuration, {mode:0o600}); await writeFile(document,input,{mode:0o600});
  await writeFile(auth, JSON.stringify({format:"breditor/relay-auth",formatVersion:1,origins:[origin],accounts:Object.entries(tokens).map(([principal,token])=>({principal,tokenHash:[...createHash("sha256").update(token).digest()]}))}),{mode:0o600});
  const operations = join(directory, "operations.json");
  if (assetRetention) await writeFile(operations, JSON.stringify({
    format:"breditor/relay-operations",formatVersion:1,
    assetRetention:{mode:"delete",graceSeconds:3600,intervalSeconds:60}
  }), {mode:0o600});
  let child, exit, address;
  async function stop(signal="SIGTERM") {
    if (!child) return;
    const current = child; child = undefined;
    current.kill(signal);
    const timer = setTimeout(()=>current.kill("SIGKILL"), 3000);
    try { return await exit; } finally { clearTimeout(timer); }
  }
  async function start(bind="127.0.0.1:0") {
    const args=documentApi?["serve-documents",rooms,auth,api,bind]:["serve",log,auth,bind];
    child = spawn(executable,[...args,...(assetRetention?["--operations",operations]:[])],{cwd:root,stdio:["ignore","pipe","pipe"]});
    const current = child;
    exit = new Promise(resolveExit=>{current.once("exit",(code,signal)=>resolveExit({code,signal}));current.once("error",()=>resolveExit({code:null,signal:null}));});
    address = await new Promise((resolveAddress,reject)=>{
      let stdout="",stderr="";
      const timer=setTimeout(()=>reject(Error("Rust relay start timed out")),10_000);
      const fail=error=>{clearTimeout(timer);reject(error);};
      current.once("error",fail);current.once("exit",()=>fail(Error(`Rust relay exited before listening: ${stderr}`)));
      current.stderr.on("data",b=>{stderr=(stderr+b.toString()).slice(-16_384);});
      current.stdout.on("data",b=>{stdout+=b.toString();if(stdout.length>2048){fail(Error("Unbounded relay startup output"));return;}const newline=stdout.indexOf("\n");if(newline<0)return;try{const result=JSON.parse(stdout.slice(0,newline));if(result.kind!=="listening"||!/^127\.0\.0\.1:\d+$/.test(result.address))throw Error("Invalid loopback relay address");clearTimeout(timer);resolveAddress(result.address);}catch(e){fail(e);}});
    });
    return `ws://${address}${documentApi?"/rooms/room":""}/ws`;
  }
  try {
    const apiRequest=(principal,path,options={})=>fetch(`http://${address}/documents/v1/rooms${path}`,{
      signal:AbortSignal.timeout(10_000),...options,headers:{authorization:`Bearer ${tokens[principal]}`,"x-breditor-principal":principal,"content-type":"application/json"},
    });
    if(documentApi){
      await mkdir(rooms);
      await writeFile(api,JSON.stringify({format:"breditor/relay-document-api",formatVersion:1,creators:["owner"],isolation:{decode:true}}));
    }else{
      const mode=richLanguage===1?"init":`init${standardInline?"-standard":""}-v${richLanguage}`;
      await execute(executable,[mode,log,profile,document,"owner"],{cwd:root,timeout:10_000,maxBuffer:16_384});
    }
    const url = await start();
    if(documentApi){
      const created=await apiRequest("owner","",{method:"POST",body:JSON.stringify({room:"room",languageVersion:richLanguage,
        standard:standardInline,configuration:JSON.parse(configuration),document:JSON.parse(input),writerTransport})});
      if(created.status!==201)throw Error(`Document API room creation returned ${created.status}: ${await created.text()}`);
    }
    return {url,tokens,...(documentApi?{apiRequest}:{}),async restart(){await stop();return start();},async offline(){await stop();},async online(){if(child)throw Error("Relay already online");return start(address);},
      async restartAfterKill(){
        const stopped=await stop("SIGKILL");
        if (stopped?.signal!=="SIGKILL") throw Error("The disposable relay did not exit on SIGKILL");
        return start();
      },
      async restartWithoutExpiredRaster(asset){
        if (!assetRetention || !/^sha256:[0-9a-f]{64}$/.test(asset)) throw Error("Expired raster fixture identity");
        await stop();
        // The native sweep test proves eligibility. Start this disposable relay from the same
        // on-disk result to exercise browser recovery without waiting out a real grace period.
        await unlink(join(`${log}.assets`, `${asset.slice(7)}.asset`));
        return start(address);
      },
      async logSha256(){return createHash("sha256").update(await readFile(log)).digest("hex");},
      async dispose(){await stop();await rm(directory,{recursive:true,force:true});}};
  } catch(error) { await stop();await rm(directory,{recursive:true,force:true});throw error; }
}
