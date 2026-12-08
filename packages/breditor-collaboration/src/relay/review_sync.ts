import {selectedNativeRelayDelivery,type NativeRelayDeliveryPort} from './native_delivery.js';
import {RelayWorkCustody} from './work_custody.js';
import {SharedRichEditor} from "../core.js";
import type {SharedSelectionPolicy} from "../types.js";
import type {SharedReviewWriterClock,SharedReviewBatchReceipt,SharedReviewPolicy} from "../review_types.js";
import type {SharedReviewRelayIdentity,SharedReviewRelayOptions,SharedReviewRelayProgress,SharedReviewRelayState,SharedReviewRelayRole} from "./review_types.js";
import type {SharedRelayStatus} from "./types.js";
import {RelayChannel} from "./channel.js";
import {checkSourceCheckpoint} from "../persistence/source_checkpoint.js";
import {accountToken} from "./registration.js";
import {SharedRelayError,checkClock,checkDescriptor,clock,decimal,descriptor,frame,object,string,timeout,transportVersion} from "./validation.js";
import {reviewAccess,reviewBinding,reviewClock,reviewCursor,reviewIdentity,reviewProgress,reviewReceipt,reviewRole,reviewSource,reviewStorageIdentity,sameReceipt,reviewPending} from "./review_validation.js";
import {selectedReviewSource} from './durable_source_selection.js';
import type {DurableRelaySourcePort} from './durable_source_port.js';
import type {SharedSegmentedReviewReceipt} from "../segmented_relay/contract.js";
const attached=new WeakSet<object>(),transient=new Set(["connection_lost","connection_timeout","request_timeout","storage_unavailable","entropy_unavailable"]);
interface Waiter {target:string;resolve:()=>void;reject:(error:SharedRelayError)=>void;timer:ReturnType<typeof setTimeout>}
/** Optional metadata companion. Borrows the exact core/paired storage, does not submit document
 * edits, and never disposes owners, steals document leases, drops pending events or resets recovery. */
export class SharedReviewRelaySync<P extends SharedSelectionPolicy=SharedSelectionPolicy> {
 readonly #work:RelayWorkCustody;readonly #nativeDelivery:NativeRelayDeliveryPort|undefined;
 readonly #core:SharedRichEditor<P>;readonly #identity:SharedReviewRelayIdentity;readonly #options:SharedReviewRelayOptions<P>;
 readonly #milliseconds:number;readonly #minimum:number;readonly #maximum:number;readonly #unsubscribe:(()=>void)[]=[];
 #status:SharedRelayStatus="offline";#error:string|null=null;#acked:SharedReviewWriterClock|null=null;#receipt:SharedReviewBatchReceipt|null=null;#local:string;
 #progress:SharedReviewRelayProgress;#channel:RelayChannel|undefined;#abort:AbortController|undefined;#epoch=0;#ready=false;#wanted=false;#closed=false;
 #serial=Promise.resolve();#connecting:Promise<void>|undefined;#queued=false;#dirty=false;#latestDocument:string|undefined;#retry:ReturnType<typeof setTimeout>|undefined;#attempts=0;
 #role:SharedReviewRelayRole=null;#reported:string|null=null;#notifyQueued=false;#waiters=new Set<Waiter>();
 readonly #durableSource:DurableRelaySourcePort|undefined;
 constructor(options:SharedReviewRelayOptions<P>){
  const sourceOptions=options;this.#nativeDelivery=selectedNativeRelayDelivery(options,options.storage.core);
  if(this.#nativeDelivery)options={...options,autoConnect:false,storage:this.#nativeDelivery.reviewStorage<P>()};
  this.#options={...options};this.#core=options.storage.core;this.#identity=reviewIdentity(options.identity);
  this.#durableSource=selectedReviewSource(sourceOptions);
  if(attached.has(this.#core))throw new SharedRelayError("review_relay_already_attached");if(!this.#core.supportsReviewTransport())throw new SharedRelayError("review_transport_unavailable");
  const stored=options.storage.reviewRelayIdentity();if(!stored||JSON.stringify(reviewStorageIdentity(stored))!==JSON.stringify(reviewStorageIdentity(this.#identity)))throw new SharedRelayError("review_relay_storage_mismatch");
  if(this.#durableSource){this.#durableSource.check();if(this.#core as object!==this.#durableSource.core as object||JSON.stringify(reviewStorageIdentity(this.#identity))!==JSON.stringify(this.#durableSource.binding.review))throw new SharedRelayError("segmented_relay_source");this.#receipt=this.#durableSource.durable().reviewReceipt?.receipt??null;}
  else {if(!this.#nativeDelivery?.localReviewBinding())checkSourceCheckpoint(this.#core,this.#identity.room,this.#identity.documentWriter);this.#receipt=this.#nativeDelivery?.reviewReceipt()?.receipt??null;}
  if(transportVersion(this.#identity.writerTransport)===2?!this.#core.supportsWriterTransportV2():!this.#core.supportsWriterTransport())throw new SharedRelayError("writer_transport_unavailable");
  const own=this.#core.localReviewClock();this.#local=own.through;if(own.actor!==this.#identity.actor)throw new SharedRelayError("review_actor_mismatch");this.#core.reviewWriterClock(own.actor,this.#identity.principal);
  if(this.#identity.reviewEditing==="read_only"&&own.through!=="0")throw new SharedRelayError("review_observer_authored");
  this.#progress=reviewProgress(options.storage.reviewRelayProgress(),stored);if(this.#progress.accepted)this.#checkClock(this.#progress.accepted,this.#identity.principal);
  this.#milliseconds=timeout(options.requestTimeoutMs);this.#minimum=options.reconnectMinimumMs??500;this.#maximum=options.reconnectMaximumMs??30000;if(!Number.isInteger(this.#minimum)||!Number.isInteger(this.#maximum)||this.#minimum<50||this.#minimum>this.#maximum||this.#maximum>30000)throw new SharedRelayError("reconnect_limits");
  this.#work=new RelayWorkCustody(this.#core,()=>!this.#wanted&&(!this.#closed?this.#status==='offline':true),()=>new SharedRelayError('review_recovery_in_use'),this.#nativeDelivery?.admission);
  try{const listener=()=>this.#schedule();this.#unsubscribe.push(this.#nativeDelivery?nativeSubscribeIntrinsic.call(this.#core,listener):this.#core.subscribe(listener));this.#unsubscribe.push(this.#nativeDelivery?nativeReviewSubscribeIntrinsic.call(this.#core,listener):this.#core.subscribeReview(listener));attached.add(this.#core);this.#nativeDelivery?.track(()=>nativeDisposeIntrinsic.call(this),()=>nativeDrainIntrinsic.call(this));}catch(error){for(const off of this.#unsubscribe)off();this.#work.retire(()=>attached.delete(this.#core));throw error;}this.#wanted=options.autoConnect!==false;if(this.#wanted)queueMicrotask(()=>{if(this.#wanted&&!this.#closed)void this.connect().catch(()=>{});});
 }
 state():SharedReviewRelayState{return {status:this.#status,actor:this.#identity.actor,localThrough:this.#local,serverThrough:this.#acked?.through??null,cursor:this.#progress.cursor?{...this.#progress.cursor}:null,pending:this.#local!==(this.#acked?.through??"0"),error:this.#error,lastReceipt:this.#receipt?{...this.#receipt}:null};}
 #active(epoch:number):boolean{return !this.#closed&&this.#epoch===epoch;}
 #enqueue(work:()=>Promise<void>):Promise<void>{const task=this.#work.run(()=>this.#serial.then(work));this.#serial=task.catch(()=>{});return task;}
 #notify():void{if(this.#notifyQueued)return;this.#notifyQueued=true;queueMicrotask(()=>{this.#notifyQueued=false;try{this.#options.onState?.(this.state());}catch{/* Reporting never mutates either owner. */}});}
 #report(error:SharedRelayError):void{if(this.#reported===error.code)return;this.#reported=error.code;queueMicrotask(()=>{try{this.#options.onError?.(error);}catch{/* Host reporting is isolated. */}});}
 #reject(error:SharedRelayError):void{for(const waiter of this.#waiters){clearTimeout(waiter.timer);waiter.reject(error);}this.#waiters.clear();}
 #settle():void{this.#local=this.#core.localReviewClock().through;if(this.#ready){this.#status=this.#local===(this.#acked?.through??"0")?"ready":"pending";if(this.#acked)for(const waiter of this.#waiters)if(BigInt(this.#acked.through)>=BigInt(waiter.target)){clearTimeout(waiter.timer);this.#waiters.delete(waiter);waiter.resolve();}}this.#notify();}
 #stop():void{this.#epoch++;this.#ready=false;this.#dirty=false;this.#latestDocument=undefined;this.#connecting=undefined;this.#abort?.abort();this.#abort=undefined;const channel=this.#channel;this.#channel=undefined;channel?.close();}
 #fail(error:SharedRelayError,epoch:number):void{if(!this.#active(epoch))return;this.#stop();this.#error=error.code;this.#reject(error);this.#report(error);const retry=this.#wanted&&transient.has(error.code);this.#status=retry?"offline":error.code==="local_save_failed"?"local-save-failed":error.code==="lease_rejected"?"fenced":error.code==="permission_denied"||error.code==="token_unavailable"||error.code==="restricted_edit_refused"?"denied":"failed";this.#notify();if(retry){const delay=Math.min(this.#maximum,this.#minimum*2**Math.min(this.#attempts++,10));this.#retry=setTimeout(()=>{this.#retry=undefined;if(this.#wanted&&!this.#closed)void this.connect().catch(()=>{});},delay);}else this.#wanted=false;}
 #event(event:Record<string,unknown>,epoch:number):void{if(!this.#active(epoch))return;try{if(event["kind"]==="error"){this.#fail(new SharedRelayError(string(event["code"],64)),epoch);return;}if(event["kind"]==="catchup")this.#latestDocument=frame(event["frame"]);else if(event["kind"]!=="reviewChanged")throw new SharedRelayError("protocol_error");this.#schedule();}catch{this.#fail(new SharedRelayError("protocol_error"),epoch);}}
 #schedule():void{if(this.#closed)return;this.#local=this.#core.localReviewClock().through;this.#dirty=true;if(!this.#ready||this.#queued)return;this.#queued=true;const epoch=this.#epoch;void this.#enqueue(async()=>{if(!this.#active(epoch)||!this.#ready)return;this.#dirty=false;await this.#synchronize(epoch);}).catch(error=>{this.#fail(error instanceof SharedRelayError?error:new SharedRelayError("review_sync_failed"),epoch);}).finally(()=>{this.#queued=false;if(this.#dirty&&this.#ready)this.#schedule();});}
 #grantedRole(role:SharedReviewRelayRole):SharedReviewRelayRole{
  const access=this.#durableSource?.reviewAccess?.(reviewAccess(role));
  return access===undefined?role:access==='read_only'?null:access==='comment'?'comment':'moderator';
 }
 #checkClock(expected:SharedReviewWriterClock,principal:string):void{const local=this.#core.reviewWriterClock(expected.actor,principal);if(BigInt(expected.through)>BigInt(local.through))throw new SharedRelayError("review_server_ahead");const prefix=this.#core.reviewWriterClock(expected.actor,principal,expected.through);if(prefix.prefixDigest!==expected.prefixDigest)throw new SharedRelayError("review_history_fork");}
 async #save(progress:SharedReviewRelayProgress,epoch:number,receipt?:SharedSegmentedReviewReceipt):Promise<void>{try{this.#nativeDelivery?.check();if(this.#durableSource)await this.#durableSource.persistReview(progress,receipt);else if(this.#nativeDelivery)await this.#nativeDelivery.persistReviewProgress(progress,receipt);else await this.#options.storage.persistReviewRelayProgress(progress);}catch{throw new SharedRelayError("local_save_failed");}if(!this.#active(epoch))throw new SharedRelayError("disconnected");this.#progress=reviewProgress(this.#options.storage.reviewRelayProgress(),reviewStorageIdentity(this.#identity));}
 async #readClock(channel:RelayChannel):Promise<SharedReviewWriterClock>{const response=await channel.request({kind:"reviewClock",actor:this.#identity.actor});if(response["kind"]!=="reviewClock")throw new SharedRelayError("protocol_error");const proof=reviewClock(response["clock"],this.#identity.actor);this.#checkClock(proof,this.#identity.principal);if(this.#progress.accepted&&BigInt(proof.through)<BigInt(this.#progress.accepted.through))throw new SharedRelayError("server_rollback");return proof;}
 async #document(channel:RelayChannel,input:string,epoch:number):Promise<void>{const response=await channel.request({kind:"clock",writer:this.#identity.documentWriter});if(response["kind"]!=="clock")throw new SharedRelayError("protocol_error");checkClock(this.#core,clock(response["clock"],this.#identity.documentWriter),transportVersion(this.#identity.writerTransport));if(!this.#active(epoch))throw new SharedRelayError("disconnected");if(this.#nativeDelivery)this.#nativeDelivery.receiveDocument(input);else await this.#core.receiveFrame(input,{signal:this.#abort!.signal});}
 async #verifyCursor(channel:RelayChannel):Promise<void>{const cursor=this.#progress.cursor;if(!cursor)return;const response=await channel.request({kind:"reviewCursorProof",cursor});if(response["kind"]!=="reviewCursorProof")throw new SharedRelayError("protocol_error");const proof=object(response["proof"]);if(JSON.stringify(reviewCursor(proof["cursor"],this.#identity.binding))!==JSON.stringify(cursor))throw new SharedRelayError("review_cursor_mismatch");const prefixes=proof["prefixes"];if(!Array.isArray(prefixes)||prefixes.length>1023)throw new SharedRelayError("protocol_error");const actors=new Set();for(const entry of prefixes){const item=object(entry),prefix=reviewClock(item["clock"]);if(actors.has(prefix.actor))throw new SharedRelayError("protocol_error");actors.add(prefix.actor);this.#checkClock(prefix,string(item["principal"],256));}}
 /** Explicit retry never discards local state. Fenced/denied writers are not automatically stolen back. */
 async connect():Promise<void>{
  if(this.#closed)throw new SharedRelayError("closed");this.#work.checkAllowed();this.#nativeDelivery?.check();this.#wanted=true;clearTimeout(this.#retry);this.#retry=undefined;if(this.#connecting)return this.#connecting;if(this.#ready){this.#schedule();return;}
  this.#stop();const epoch=this.#epoch,abort=new AbortController();this.#abort=abort;this.#status="connecting";this.#error=null;this.#notify();
  const work=this.#enqueue(async()=>{
   try{await this.#options.storage.flush();}catch{throw new SharedRelayError("local_save_failed");}if(!this.#active(epoch))throw new SharedRelayError("disconnected");this.#progress=reviewProgress(this.#options.storage.reviewRelayProgress(),reviewStorageIdentity(this.#identity));
   this.#nativeDelivery?.check();const token=await accountToken(this.#options.getToken,abort.signal,this.#milliseconds),channel=await RelayChannel.openReview(this.#identity.endpoint,this.#milliseconds,event=>this.#event(event,epoch),error=>this.#fail(error,epoch),abort.signal);if(!this.#active(epoch)){channel.close();throw new SharedRelayError("disconnected");}this.#channel=channel;
   const observer=this.#identity.reviewEditing==="read_only",capabilities=[...(transportVersion(this.#identity.writerTransport)===2?["writerTransportV2"]:[]),"reviewV1","reviewLineageV1",...(observer?["reviewObserverV1"]:[])],auth=await (this.#nativeDelivery?.check(),channel.request({kind:"authenticate",principal:this.#identity.principal,token,capabilities}));
   if(auth["kind"]!=="authenticated"||JSON.stringify(auth["capabilities"])!==JSON.stringify(capabilities))throw new SharedRelayError("review_transport_mismatch");checkDescriptor(this.#core,descriptor(auth["descriptor"]));const lane=object(auth["reviewDescriptor"]);if(lane["format"]!=="breditor/relay-review"||lane["formatVersion"]!==1||reviewBinding(lane["binding"])!==this.#identity.binding)throw new SharedRelayError("review_binding_mismatch");
   const granted=reviewRole(auth["reviewRole"]);this.#role=observer?null:this.#grantedRole(granted);await this.#readClock(channel);await this.#verifyCursor(channel);
   if(observer||this.#role!==null){this.#nativeDelivery?.check();const resumed=await channel.request({kind:observer?"reviewResumeObserver":"reviewResume",actor:this.#identity.actor,credential:this.#identity.credential});if(resumed["kind"]!==(observer?"reviewObserverResumed":"reviewResumed")||object(resumed["lease"])["actor"]!==this.#identity.actor)throw new SharedRelayError("review_actor_mismatch");}
   const accepted=await this.#readClock(channel);await this.#document(channel,frame(auth["frame"]),epoch);await this.#save({...this.#progress,accepted,sequence:this.#progress.accepted?.through===accepted.through?this.#progress.sequence:null},epoch);this.#acked=accepted;if(this.#nativeDelivery)this.#nativeDelivery.setReviewAccess(reviewAccess(this.#role));else this.#core.setReviewAccess(reviewAccess(this.#role));this.#ready=true;this.#reported=null;this.#attempts=0;await this.#synchronize(epoch);
  }).catch(error=>{const failure=error instanceof SharedRelayError?error:new SharedRelayError("review_sync_failed");this.#fail(failure,epoch);throw failure;});this.#connecting=work;try{await work;}finally{if(this.#connecting===work)this.#connecting=undefined;}
 }
 async #pull(channel:RelayChannel,epoch:number):Promise<void>{
  let more;do{
   const before=this.#progress.cursor,response=await channel.request({kind:"reviewSync",cursor:before});if(response["kind"]!=="reviewCatchup")throw new SharedRelayError("protocol_error");const page=object(response["page"]),lane=object(page["descriptor"]);if(lane["format"]!=="breditor/relay-review"||lane["formatVersion"]!==1||reviewBinding(lane["binding"])!==this.#identity.binding||new TextEncoder().encode(JSON.stringify(page)).length>4*1024*1024)throw new SharedRelayError("protocol_error");const cursor=reviewCursor(page["cursor"],this.#identity.binding),batches=page["batches"];more=page["more"];if(typeof more!=="boolean"||!Array.isArray(batches)||batches.length>4096||before&&BigInt(cursor.after)<BigInt(before.after)||more&&!batches.length)throw new SharedRelayError("protocol_error");
   let previous=before?.after??"0";for(const raw of batches){if(!this.#active(epoch))throw new SharedRelayError("disconnected");const batch=object(raw),sequence=decimal(batch["sequence"]);if(BigInt(sequence)<=BigInt(previous)||BigInt(sequence)>BigInt(cursor.after))throw new SharedRelayError("review_cursor_mismatch");previous=sequence;const source=reviewSource(batch["source"]),input=frame(batch["frame"]),expected=reviewReceipt(batch["receipt"]);if(source.actor!==expected.actor)throw new SharedRelayError("receipt_mismatch");const outcome=this.#nativeDelivery?this.#nativeDelivery.receiveReview(input,source):this.#core.receiveReview(input,source);if(outcome.kind==="pending")throw new SharedRelayError("review_dependencies_missing");if(!sameReceipt(this.#core.retainedReviewReceipt(input,source),expected))throw new SharedRelayError("receipt_mismatch");}
   if(batches.length&&cursor.after!==previous||!batches.length&&before&&cursor.after!==before.after)throw new SharedRelayError("review_cursor_mismatch");const granted=reviewRole(page["currentRole"]);this.#role=this.#identity.reviewEditing==="read_only"?null:this.#grantedRole(granted);if(this.#nativeDelivery)this.#nativeDelivery.setReviewAccess(reviewAccess(this.#role));else this.#core.setReviewAccess(reviewAccess(this.#role));await this.#save({...this.#progress,cursor},epoch);
  }while(more&&this.#active(epoch));
 }
 async #synchronize(epoch:number):Promise<void>{
  const channel=this.#channel;if(!channel||!this.#active(epoch))return;this.#status="syncing";this.#notify();
  const response=await channel.request({kind:"sync"});if(response["kind"]!=="catchup")throw new SharedRelayError("protocol_error");const current=frame(response["frame"]),latest=this.#latestDocument;this.#latestDocument=undefined;await this.#document(channel,current,epoch);if(latest!==undefined&&latest!==current)await this.#document(channel,latest,epoch);await this.#pull(channel,epoch);
  if(this.#role!==null&&this.#acked){
   let target=this.#core.localReviewClock().through;for(const waiter of this.#waiters)if(BigInt(waiter.target)>BigInt(this.#acked.through)&&BigInt(waiter.target)<BigInt(target))target=waiter.target;if(BigInt(target)>BigInt(this.#acked.through)){
    while(this.#active(epoch)&&BigInt(this.#acked.through)<BigInt(target)){
     const input=this.#core.exportReviewThrough(this.#acked.through,target),policy:SharedReviewPolicy={actor:this.#identity.actor,principal:this.#identity.principal,access:"read_only"},expected=this.#core.retainedReviewReceipt(input,policy);
     try{await this.#options.storage.flush();if(this.#options.flushDocument)await this.#options.flushDocument();}catch(error){throw error instanceof SharedRelayError?error:new SharedRelayError("local_save_failed");}if(!this.#active(epoch))throw new SharedRelayError("disconnected");
     this.#nativeDelivery?.check();const result=await channel.request({kind:"reviewSubmit",frame:input});if(result["kind"]!=="reviewAdmission")throw new SharedRelayError("protocol_error");const admission=object(result["admission"]);if(reviewPending(admission)){this.#settle();return;}if(admission["kind"]!=="durable"||typeof admission["duplicate"]!=="boolean")throw new SharedRelayError("protocol_error");const received=reviewReceipt(admission["receipt"]);if(!sameReceipt(expected,received))throw new SharedRelayError("receipt_mismatch");
     const accepted={actor:received.actor,through:received.through,prefixDigest:received.prefixDigest},sequence=decimal(admission["sequence"]);await this.#save({...this.#progress,accepted,sequence},epoch,{sequence,receipt:received});this.#acked=accepted;this.#receipt=received;this.#settle();
    }
   }
  }
  this.#settle();
 }
 /** Wait for this call's authored review end to be server durable and paired-local durable. */
 flush():Promise<void>{if(this.#closed)return Promise.reject(new SharedRelayError("closed"));try{this.#nativeDelivery?.check();}catch(error){return Promise.reject(error);}if(this.#error&&!this.#wanted)return Promise.reject(new SharedRelayError(this.#error));const target=this.#core.localReviewClock().through;if(this.#acked&&BigInt(this.#acked.through)>=BigInt(target))return Promise.resolve();if(!this.#wanted)return Promise.reject(new SharedRelayError(this.#error??"offline"));if(this.#waiters.size>=16)return Promise.reject(new SharedRelayError("flush_budget"));return new Promise((resolve,reject)=>{const waiter:Waiter={target,resolve,reject,timer:setTimeout(()=>{this.#waiters.delete(waiter);reject(new SharedRelayError("sync_timeout"));},30000)};this.#waiters.add(waiter);this.#schedule();});}
 /** Await real disconnected/disposed work without retrying persistence or
  * treating imported native comments as an outgoing server acknowledgement. */
 async waitForDisconnected():Promise<void>{
  const epoch=this.#epoch,check=()=>{if(this.#wanted||epoch!==this.#epoch||!this.#closed&&this.#status!=='offline')throw new SharedRelayError('review_recovery_in_use');};
  await this.#work.wait(check);
 }
 disconnect():void{if(this.#closed)return;this.#wanted=false;clearTimeout(this.#retry);this.#retry=undefined;this.#stop();this.#status="offline";this.#error=null;this.#reject(new SharedRelayError("disconnected"));this.#notify();}
 /** Networking only; dispose this adapter before closing its borrowed paired session. */
 dispose():void{if(this.#closed)return;this.disconnect();this.#closed=true;this.#status="closed";for(const off of this.#unsubscribe)off();this.#work.retire(()=>attached.delete(this.#core));this.#notify();}
}

const nativeSubscribeIntrinsic=SharedRichEditor.prototype.subscribe,nativeReviewSubscribeIntrinsic=SharedRichEditor.prototype.subscribeReview,nativeDisposeIntrinsic=SharedReviewRelaySync.prototype.dispose,nativeDrainIntrinsic=SharedReviewRelaySync.prototype.waitForDisconnected;
