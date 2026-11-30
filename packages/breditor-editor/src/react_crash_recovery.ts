import {checkCrashRecoveryOptions,type CrashRecoveryOptions} from "./crash_recovery.js";

export type ReactLocalEditorPhase="starting"|"ready"|"failed"|"restarting"|"recovery-failed";

/** Preserve per-session callbacks and ignore reports from a retired React mount. */
export function reactCrashRecovery(
 options:CrashRecoveryOptions|undefined, signal:AbortSignal, setPhase:(phase:ReactLocalEditorPhase)=>void,
):CrashRecoveryOptions|undefined {
 if(options===undefined)return undefined;
 const {maxRestarts,windowMs,onCrash,onRestarted,onFailed}=checkCrashRecoveryOptions(options);
 return {maxRestarts,windowMs,
  onCrash(diagnostic){
   if(signal.aborted)return;
   setPhase("restarting");
   onCrash?.(diagnostic);
  },
  onRestarted(diagnostic){
   if(signal.aborted)return;
   setPhase("ready");
   onRestarted?.(diagnostic);
  },
  onFailed(diagnostic){
   if(signal.aborted)return;
   setPhase("recovery-failed");
   onFailed?.(diagnostic);
  },
 };
}
