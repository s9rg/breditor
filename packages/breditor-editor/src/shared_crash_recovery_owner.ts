/** Stable shared editor objects over a shared crash supervisor: every call reaches the current writer. */
import type {SharedRestrictedEditingOptions} from "./shared_restricted_editing.js";
import type {SharedEditorSession} from "./shared_session.js";
import type {SharedRelaySync} from "@breditor/collaboration";
import type {SharedDocumentEditorSession} from "./shared_document_session.js";
import type {SharedCrashRecoveryHost,SharedCrashRecoveryState,SharedCrashSupervisor,SharedSupervisedOwner} from "./shared_crash_recovery.js";
/** Live host policy carried into a reopened writer's options. */
export interface SharedRecoveryPolicy {readOnly:boolean|undefined;restricted:SharedRestrictedEditingOptions|undefined}
export interface RecoverableSharedEditorSession extends SharedEditorSession,SharedCrashRecoveryHost {
 /** The current writer's watchdog-owned relay (`crashRecovery.relay`), or null without one. */
 relay():SharedRelaySync|null;
}
export interface RecoverableSharedDocumentEditorSession extends SharedDocumentEditorSession,SharedCrashRecoveryHost {
 /** The current writer's watchdog-owned document relay (`crashRecovery.relay`), or null without one. */
 relay():SharedRelaySync<"document-v1">|null;
}
type Common=SharedEditorSession|SharedDocumentEditorSession;
abstract class RecoverableShared<O extends Common> implements SharedCrashRecoveryHost {
 protected readonly supervisor:SharedCrashSupervisor<O&SharedSupervisedOwner>;protected readonly policy:SharedRecoveryPolicy;
 constructor(supervisor:SharedCrashSupervisor<O&SharedSupervisedOwner>,policy:SharedRecoveryPolicy){this.supervisor=supervisor;this.policy=policy;}
 /** The current writer's nodes; after a restart these are new elements in the same host. */
 get surface():HTMLDivElement{return this.supervisor.last.surface;}
 get toolbar():HTMLDivElement{return this.supervisor.last.toolbar;}
 get status():HTMLParagraphElement{return this.supervisor.last.status;}
 /** True after any restart: the current writer was reopened from its durable journal. */
 get recovered():boolean{return this.supervisor.last.recovered;}
 /** The current writer's core. After a restart it is a new core: attach relay/presence adapters again in `onRestarted`. */
 get core():O["core"]{return this.supervisor.last.core;}
 recovery():SharedCrashRecoveryState{return this.supervisor.state();}
 /** The current writer's watchdog-owned relay (`crashRecovery.relay`), or null. It is replaced after a restart
  * and disposed when a writer crashes or the editor closes; read it again rather than keeping it. */
 relay():never{return (this.supervisor.attached??null) as never;}
 historyPolicy():"explicit"|"typing-v1"{return this.supervisor.call(owner=>owner.historyPolicy!());}
 searchHistoryPolicy():"search-v1"|null{return this.supervisor.call(owner=>owner.searchHistoryPolicy!());}
 execute(...args:Parameters<SharedEditorSession["execute"]>):void{this.supervisor.call(owner=>owner.execute(...args));}
 focus():void{this.supervisor.call(owner=>owner.focus());}
 refreshAssets():void{this.supervisor.call(owner=>owner.refreshAssets());}
 supportsCrossReferences():boolean{return this.supervisor.call(owner=>owner.supportsCrossReferences());}
 supportsCrossReferenceTargets():boolean{return this.supervisor.call(owner=>owner.supportsCrossReferenceTargets());}
 crossReferenceIssues():ReturnType<SharedEditorSession["crossReferenceIssues"]>{return this.supervisor.call(owner=>owner.crossReferenceIssues());}
 setReadOnly(value:boolean,revision?:string):boolean{const changed=this.supervisor.call(owner=>owner.setReadOnly(value,revision));this.policy.readOnly=value;return changed;}
 setRestrictedEditing(...args:Parameters<SharedEditorSession["setRestrictedEditing"]>):boolean{
  return this.supervisor.call(owner=>owner.setRestrictedEditing(...args));
 }
 closeTypingGroup(revision?:string):boolean{return this.supervisor.call(owner=>owner.closeTypingGroup(revision));}
 search():ReturnType<SharedEditorSession["search"]>{return this.supervisor.call(owner=>owner.search());}
 source():ReturnType<SharedEditorSession["source"]>{return this.supervisor.call(owner=>owner.source());}
 writing():ReturnType<SharedEditorSession["writing"]>{return this.supervisor.call(owner=>owner.writing());}
 fullscreen():ReturnType<SharedEditorSession["fullscreen"]>{return this.supervisor.call(owner=>owner.fullscreen());}
 contextUi():ReturnType<SharedEditorSession["contextUi"]>{return this.supervisor.call(owner=>owner.contextUi());}
 aiTools():ReturnType<SharedEditorSession["aiTools"]>{return this.supervisor.call(owner=>owner.aiTools());}
 agentTools(...args:Parameters<SharedEditorSession["agentTools"]>):ReturnType<SharedEditorSession["agentTools"]>{return this.supervisor.call(owner=>owner.agentTools(...args));}
 setPlaceholderLabel(label:string|null):void{this.supervisor.setPlaceholderLabel(label);}
 uiLocale():ReturnType<SharedEditorSession["uiLocale"]>{return this.supervisor.call(owner=>owner.uiLocale());}
 checkpointJson():string{return this.supervisor.call(owner=>owner.checkpointJson());}
 state():ReturnType<SharedEditorSession["state"]>{return this.supervisor.call(owner=>owner.state());}
 flush():Promise<void>{return this.supervisor.callAsync(owner=>owner.flush());}
 retrySave():Promise<void>{return this.supervisor.callAsync(owner=>owner.retrySave());}
 /** Ordinary durable close while running (retry it after a failure). During a restart or after a failure it
  * cancels recovery and releases the frozen host; the crashed writer's durable journal is never deleted. */
 close():Promise<void>{return this.supervisor.close();}
 discardAndClose():Promise<void>{return this.supervisor.discardAndClose();}
}
export class RecoverableSharedSessionOwner extends RecoverableShared<SharedEditorSession> implements RecoverableSharedEditorSession {
 select(...args:Parameters<SharedEditorSession["select"]>):void{this.supervisor.call(owner=>owner.select(...args));}
 toolbarControls():ReturnType<SharedEditorSession["toolbarControls"]>{return this.supervisor.last.toolbarControls();}
 rangePolicy():ReturnType<SharedEditorSession["rangePolicy"]>{return this.supervisor.call(owner=>owner.rangePolicy());}
 insertImageReference(...args:Parameters<SharedEditorSession["insertImageReference"]>):string{return this.supervisor.call(owner=>owner.insertImageReference(...args));}
 insertImageFromUrl(...args:Parameters<SharedEditorSession["insertImageFromUrl"]>):ReturnType<SharedEditorSession["insertImageFromUrl"]>{return this.supervisor.callAsync(owner=>owner.insertImageFromUrl(...args));}
 openImageUrlForm():void{this.supervisor.call(owner=>owner.openImageUrlForm());}
 view():ReturnType<SharedEditorSession["view"]>{return this.supervisor.call(owner=>owner.view());}
}
export class RecoverableSharedDocumentSessionOwner extends RecoverableShared<SharedDocumentEditorSession> implements RecoverableSharedDocumentEditorSession {
 selectionPolicy():"document-v1"{return "document-v1";}
 rangePolicy():"general-v1"{return "general-v1";}
 toolbarControls():ReturnType<SharedDocumentEditorSession["toolbarControls"]>{return this.supervisor.last.toolbarControls();}
 select(...args:Parameters<SharedDocumentEditorSession["select"]>):void{this.supervisor.call(owner=>owner.select(...args));}
 selectDocument(...args:Parameters<SharedDocumentEditorSession["selectDocument"]>):void{this.supervisor.call(owner=>owner.selectDocument(...args));}
 replaceDocumentPlainText(...args:Parameters<SharedDocumentEditorSession["replaceDocumentPlainText"]>):void{this.supervisor.call(owner=>owner.replaceDocumentPlainText(...args));}
 pasteDocumentClipboard(...args:Parameters<SharedDocumentEditorSession["pasteDocumentClipboard"]>):void{this.supervisor.call(owner=>owner.pasteDocumentClipboard(...args));}
 collapseDocumentSelection(...args:Parameters<SharedDocumentEditorSession["collapseDocumentSelection"]>):void{this.supervisor.call(owner=>owner.collapseDocumentSelection(...args));}
 view():ReturnType<SharedDocumentEditorSession["view"]>{return this.supervisor.call(owner=>owner.view());}
}
