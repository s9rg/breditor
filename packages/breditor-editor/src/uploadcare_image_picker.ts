import type {RichImageUrlPicker} from "@breditor/experimental-rich-content";

export interface UploadcareImagePickerOptions {
 /** The regular uploader's `uc-upload-ctx-provider`. Dedicate this context to one picker. */
 readonly context: EventTarget;
 /** Open the host's uploader, for example with `api.navigate("start-from")`. Async openers honor the signal. */
 readonly open: (signal: AbortSignal) => void | Promise<void>;
 /** Close the host's uploader on cancellation, for example with `api.navigate(null)`. */
 readonly close?: () => void;
}

interface UploadcareEntry {
 readonly status?: unknown;
 readonly isImage?: unknown;
 readonly uuid?: unknown;
 readonly cdnUrl?: unknown;
}

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;

function chosenImage(event: Event): {readonly url: string} {
 // Uploadcare builds some collection fields on first read. Read them while handling Done.
 const collection = (event as CustomEvent<{
  readonly status?: unknown;
  readonly allEntries?: readonly (UploadcareEntry | null)[];
 }>).detail;
 const entries = collection?.allEntries;
 const entry: UploadcareEntry | null | undefined = entries?.[0];
 if (collection?.status !== "success" || !Array.isArray(entries) || entries.length !== 1 ||
     entry?.status !== "success" || entry.isImage !== true ||
     typeof entry.uuid !== "string" || entry.uuid.length !== 36 || !uuidPattern.test(entry.uuid) ||
     typeof entry.cdnUrl !== "string" || !entry.cdnUrl.trim()) {
  throw new TypeError("Uploadcare Done must contain exactly one uploaded image");
 }
 // Crops and other image edits are part of the delivery URL. Retrieval applies the host's URL policy.
 return {url: entry.cdnUrl};
}

/** Adapt the host's single-image Uploadcare File Uploader to the editor's image URL picker. */
export function createUploadcareImagePicker({context, open, close}: UploadcareImagePickerOptions): RichImageUrlPicker {
 if (!context || typeof context.addEventListener !== "function" || typeof context.removeEventListener !== "function" ||
     typeof open !== "function" || close !== undefined && typeof close !== "function") {
  throw new TypeError("Expected an Uploadcare context and host modal controls");
 }
 let active = false;
 return async signal => {
  signal.throwIfAborted();
  if (active) throw new Error("The Uploadcare image picker is already open");
  active = true;
  return new Promise<Awaited<ReturnType<RichImageUrlPicker>>>((resolve, reject) => {
   let pending = true;
   const finish = (settle: () => void): void => {
    if (!pending) return;
    pending = false;
    context.removeEventListener("done-click", onDone);
    context.removeEventListener("modal-close", onClose);
    signal.removeEventListener("abort", onAbort);
    try { settle(); }
    finally { active = false; }
   };
   const onDone = (event: Event): void => {
    if (event.target !== context) return;
    try {
     const image = chosenImage(event);
     finish(() => resolve(image));
    } catch (error) {
     finish(() => reject(error));
    }
   };
   const onClose = (event: Event): void => {
    if (event.target === context &&
        (event as CustomEvent<{readonly hasActiveModals?: boolean}>).detail?.hasActiveModals === false) {
     finish(() => resolve(null));
    }
   };
   const onAbort = (): void => {
    finish(() => {
     try { close?.(); }
     catch { /* The host modal may already have been disposed. */ }
     reject(signal.reason);
    });
   };
   context.addEventListener("done-click", onDone);
   context.addEventListener("modal-close", onClose);
   signal.addEventListener("abort", onAbort, {once: true});
   try { void Promise.resolve(open(signal)).catch(error => finish(() => reject(error))); }
   catch (error) { finish(() => reject(error)); }
  });
 };
}
