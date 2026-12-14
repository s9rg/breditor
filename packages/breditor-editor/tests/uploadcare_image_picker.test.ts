import {expect,it,vi} from "vitest";
import {createUploadcareImagePicker} from "../src/uploadcare_image_picker.js";

const uuid = "17be4678-dab7-4bc7-8753-28914a22960a";
const original = `https://project.ucarecd.net/${uuid}/`;
const cropped = `https://images.example.test/${uuid}/-/crop/64x32/0,0/?token=example`;
const image = {status: "success", isImage: true, uuid, cdnUrl: cropped};
const emit = (context: EventTarget, type: string, detail: unknown) =>
 context.dispatchEvent(new CustomEvent(type, {detail}));
const done = (context: EventTarget, ...entries: unknown[]) =>
 emit(context, "done-click", {status: "success", allEntries: entries});
const modal = (context: EventTarget, hasActiveModals: boolean) =>
 emit(context, "modal-close", {modalId: "cloud-image-edit", hasActiveModals});

it("waits for Done after a crop and keeps the final URL, including custom delivery hosts and modifiers", async () => {
 const context = document.createElement("uc-upload-ctx-provider");
 const open = vi.fn();
 const close = vi.fn();
 const signal = new AbortController().signal;
 const pick = createUploadcareImagePicker({context, open, close});
 const pending = pick(signal);
 const settled = vi.fn();
 void pending.then(settled);
 expect(open).toHaveBeenCalledExactlyOnceWith(signal);

 emit(context, "file-upload-success", {...image, cdnUrl: original});
 emit(context, "file-upload-failed", {...image, status: "failed"});
 modal(context, true);
 emit(context, "file-url-changed", image);
 await Promise.resolve();
 expect(settled).not.toHaveBeenCalled();

 let reads = 0;
 emit(context, "done-click", {
  status: "success",
  get allEntries() { reads++; return [image]; },
 });
 expect(reads).toBe(1);
 // Regular mode emits Done and then closes the same flow.
 modal(context, false);
 await expect(pending).resolves.toEqual({url: cropped});
 expect(close).not.toHaveBeenCalled();
});

it("resolves dismissal without picking an entry and a later call can use the same context", async () => {
 const context = new EventTarget();
 const pick = createUploadcareImagePicker({context, open() {}});
 const first = pick(new AbortController().signal);
 modal(context, false);
 await expect(first).resolves.toBeNull();

 const second = pick(new AbortController().signal);
 done(context, image);
 await expect(second).resolves.toEqual({url: cropped});
});

it("ignores bubbled events from a nested uploader context", async () => {
 const context = document.createElement("uc-upload-ctx-provider");
 const nested = context.appendChild(document.createElement("uc-upload-ctx-provider"));
 const pick = createUploadcareImagePicker({context, open() {}});
 const pending = pick(new AbortController().signal);
 const settled = vi.fn();
 void pending.then(settled);

 nested.dispatchEvent(new CustomEvent("done-click", {bubbles: true, detail: {status: "success", allEntries: [image]}}));
 nested.dispatchEvent(new CustomEvent("modal-close", {bubbles: true, detail: {hasActiveModals: false}}));
 await Promise.resolve();
 expect(settled).not.toHaveBeenCalled();
 modal(context, false);
 await expect(pending).resolves.toBeNull();
});

it.each([
 {status: "success", allEntries: []},
 {status: "success", allEntries: [image, image]},
 {status: "failed", allEntries: [image]},
 {status: "success", allEntries: [{...image, status: "idle"}]},
 {status: "success", allEntries: [{...image, isImage: false}]},
 {status: "success", allEntries: [{...image, uuid: null}]},
 {status: "success", allEntries: [{...image, uuid: original}]},
 {status: "success", allEntries: [{...image, cdnUrl: null}]},
])("refuses an invalid Done result (%j)", async collection => {
 const context = new EventTarget();
 const pick = createUploadcareImagePicker({context, open() {}});
 const pending = pick(new AbortController().signal);
 emit(context, "done-click", collection);
 await expect(pending).rejects.toThrow("exactly one uploaded image");
});

it("detaches listeners before invoking the host close handler on abort", async () => {
 const context = new EventTarget();
 const signal = new AbortController();
 const remove = vi.spyOn(context, "removeEventListener");
 const removeAbort = vi.spyOn(signal.signal, "removeEventListener");
 const close = vi.fn(() => {
  modal(context, false);
  return {context: remove.mock.calls.slice(), abort: removeAbort.mock.calls.slice()};
 });
 const pick = createUploadcareImagePicker({context, open() {}, close});
 const pending = pick(signal.signal);
 const reason = Error("Editor closed");
 signal.abort(reason);
 await expect(pending).rejects.toBe(reason);
 expect(close).toHaveBeenCalledOnce();
 expect(close.mock.results[0]?.value).toEqual({
  context: [["done-click", expect.any(Function)], ["modal-close", expect.any(Function)]],
  abort: [["abort", expect.any(Function)]],
 });
});

it("cannot open an already aborted signal or let concurrent calls claim the same selection", async () => {
 const context = new EventTarget();
 const open = vi.fn();
 const pick = createUploadcareImagePicker({context, open});
 const stopped = new AbortController();
 const reason = Error("Stopped");
 stopped.abort(reason);
 await expect(pick(stopped.signal)).rejects.toBe(reason);
 expect(open).not.toHaveBeenCalled();

 const first = pick(new AbortController().signal);
 await expect(pick(new AbortController().signal)).rejects.toThrow("already open");
 expect(open).toHaveBeenCalledOnce();
 done(context, image);
 await expect(first).resolves.toEqual({url: cropped});
});

it("cleans up when the host rejects opening, then accepts a synchronous Done on retry", async () => {
 const context = new EventTarget();
 const failure = Error("Uploadcare unavailable");
 const open = vi.fn().mockRejectedValueOnce(failure).mockImplementationOnce(() => done(context, image));
 const pick = createUploadcareImagePicker({context, open});
 await expect(pick(new AbortController().signal)).rejects.toBe(failure);
 await expect(pick(new AbortController().signal)).resolves.toEqual({url: cropped});
});
