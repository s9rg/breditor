import assert from "node:assert/strict";
import {test} from "node:test";
import {matchesPresenceRoster,matchesReconnectRoster,observedSelectionUpdate,parsePresenceArguments} from "./record-installed-presence-capacity.mjs";

const clients=Array.from({length:63},(_,index)=>({writer:String(index+1),principal:`presence-${index+1}`,offset:"1"}));
const point=offset=>({block:"presence-paragraph",offset,affinity:"after"});
const remote=({writer,principal,offset})=>({writer,label:principal,session:`session-${writer}`,sequence:"1",error:null,
 resolution:{kind:"resolved",writer,selection:{kind:"text",anchor:point(offset),focus:point(offset)}}});

test("the workload requires a local executable and exposes no endpoint or peer-count switch",()=>{
 assert.throws(()=>parsePresenceArguments([]),/--relay needs/);
 assert.throws(()=>parsePresenceArguments(["--relay","native","--endpoint","ws://example.invalid/ws"]),/Unknown option/);
 assert.throws(()=>parsePresenceArguments(["--relay","native","--peers","1024"]),/Unknown option/);
 const options=parsePresenceArguments(["--relay","./native","--receipt","./receipt.json","--out","./measurement.json"]);
 assert.ok(options.relay.endsWith("/native"));
 assert.ok(options.receipt.endsWith("/receipt.json"));
 assert.ok(options.out.endsWith("/measurement.json"));
 assert.equal(options.reconnect,false);
 const reconnect=parsePresenceArguments(["--relay","./native","--reconnect"]);
 assert.equal(reconnect.reconnect,true);
 assert.ok(reconnect.out.endsWith("/installed-presence-capacity-reconnect.json"));
});

test("capacity and cleanup require exact distinct identities and resolved selections",()=>{
 const full=clients.map(remote);
 assert.equal(matchesPresenceRoster(full,clients),true);
 assert.equal(matchesPresenceRoster(full.slice(1),clients),false);
 assert.equal(matchesPresenceRoster([...full.slice(1),full[1]],clients),false);
 assert.equal(matchesPresenceRoster([{...full[0],label:"other"},...full.slice(1)],clients),false);
 assert.equal(matchesPresenceRoster([{...full[0],resolution:null},...full.slice(1)],clients),false);
 assert.equal(matchesPresenceRoster([{
  ...full[0],resolution:{...full[0].resolution,writer:"999"},
 },...full.slice(1)],clients),false);
 assert.equal(matchesPresenceRoster(full.slice(1),clients.slice(1)),true);
 assert.equal(matchesPresenceRoster(full,clients.slice(1)),false);
 assert.equal(matchesPresenceRoster([],[]),true);
});

test("delivery requires a newer sequence in the same session and the exact new caret",()=>{
 const prior=remote(clients[0]),sender={...clients[0],offset:"2"};
 const next={...remote(sender),sequence:"2"};
 assert.equal(observedSelectionUpdate([next],sender,prior),true);
 assert.equal(observedSelectionUpdate([{...next,sequence:"1"}],sender,prior),false);
 assert.equal(observedSelectionUpdate([{...next,session:"replacement"}],sender,prior),false);
 assert.equal(observedSelectionUpdate([{...next,sequence:"invalid"}],sender,prior),false);
 assert.equal(observedSelectionUpdate([{...prior,sequence:"2"}],sender,prior),false);
 assert.equal(observedSelectionUpdate([next],sender,undefined),false);
});

test("same writer must replace its old presence session without recycling a survivor session",()=>{
 const previous=clients.map(remote),before=new Map(previous.map(({writer,session})=>[writer,session]));
 const rejoining={...clients[0],offset:"3"};
 const replacement={...remote(rejoining),session:"replacement"};
 const survivors=previous.slice(1),expected=[rejoining,...clients.slice(1)];
 assert.equal(matchesReconnectRoster([replacement,...survivors],expected,before,rejoining.writer),true);
 assert.equal(matchesReconnectRoster([{...replacement,session:previous[0].session},...survivors],expected,before,rejoining.writer),false);
 assert.equal(matchesReconnectRoster([replacement,{...survivors[0],session:"other"},...survivors.slice(1)],expected,before,rejoining.writer),false);
 assert.equal(matchesReconnectRoster([replacement,...survivors.slice(1)],expected,before,rejoining.writer),false);
 assert.equal(matchesReconnectRoster(survivors,clients.slice(1),before),true);
 assert.equal(matchesReconnectRoster(previous,clients.slice(1),before),false);
});
