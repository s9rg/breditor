import {describe, expect, it, vi} from "vitest";
import {
 createCKBoxImagePicker, createCKFinderImagePicker, type CKBoxImagePickerConfiguration,
 type CKFinderImagePickerConfiguration, type CKFinderImagePickerInstance,
} from "../src/ckeditor_image_pickers.js";

const originalUrl = "https://images.example.test/photograph.png";
const resizedUrl = "https://images.example.test/photograph-400.png";
const asset = {data: {url: originalUrl, imageUrls: {400: resizedUrl}}};

describe("createCKBoxImagePicker", () => {
 it("takes the original URL and unmounts after a synchronous choice and close", async () => {
  const getAlt = vi.fn(() => "A mountain at dusk");
  const unmount = vi.fn();
  const mount = vi.fn(({dialog, assets}: CKBoxImagePickerConfiguration) => {
   assets.onChoose([asset]);
   dialog.onClose();
   return {unmount};
  });
  const pick = createCKBoxImagePicker({mount, getAlt});
  await expect(pick(new AbortController().signal)).resolves.toEqual({url: originalUrl, alt: "A mountain at dusk"});
  expect(getAlt).toHaveBeenCalledExactlyOnceWith(asset);
  expect(unmount).toHaveBeenCalledOnce();
 });

 it("does not mount after an early abort and ignores callbacks after cancellation", async () => {
  const unmount = vi.fn();
  const mount = vi.fn((_configuration: CKBoxImagePickerConfiguration) => ({unmount}));
  const getAlt = vi.fn();
  const pick = createCKBoxImagePicker({mount, getAlt});
  const preAborted = AbortSignal.abort();
  await expect(pick(preAborted)).rejects.toBe(preAborted.reason);
  expect(mount).not.toHaveBeenCalled();

  const abort = new AbortController();
  const removeListener = vi.spyOn(abort.signal, "removeEventListener");
  const pending = pick(abort.signal);
  abort.abort();
  await expect(pending).rejects.toBe(abort.signal.reason);
  const {assets, dialog} = mount.mock.calls[0]![0];
  assets.onChoose([asset]);
  dialog.onClose();
  expect(getAlt).not.toHaveBeenCalled();
  expect(unmount).toHaveBeenCalledOnce();
  expect(removeListener).toHaveBeenCalledExactlyOnceWith("abort", expect.any(Function));
 });

 it("returns null when the dialog closes and releases its handle once", async () => {
  const unmount = vi.fn();
  const abort = new AbortController();
  const mount = vi.fn((_configuration: CKBoxImagePickerConfiguration) => ({unmount}));
  const pending = createCKBoxImagePicker({mount})(abort.signal);
  mount.mock.calls[0]![0].dialog.onClose();
  await expect(pending).resolves.toBeNull();
  abort.abort();
  expect(unmount).toHaveBeenCalledOnce();
 });

 it("keeps one mounted dialog per picker and can open again after closing", async () => {
  const unmount = vi.fn();
  const mount = vi.fn((_configuration: CKBoxImagePickerConfiguration) => ({unmount}));
  const pick = createCKBoxImagePicker({mount});
  const first = pick(new AbortController().signal);
  await expect(pick(new AbortController().signal)).rejects.toThrow("already open");
  expect(mount).toHaveBeenCalledOnce();
  mount.mock.calls[0]![0].dialog.onClose();
  await expect(first).resolves.toBeNull();

  const second = pick(new AbortController().signal);
  mount.mock.calls[1]![0].assets.onChoose([asset]);
  await expect(second).resolves.toEqual({url: originalUrl});
  expect(unmount).toHaveBeenCalledTimes(2);
 });

 it.each([
  {name: "an empty selection", selected: []},
  {name: "multiple assets", selected: [asset, asset]},
 ])("rejects $name", async ({selected}) => {
  const unmount = vi.fn();
  const getAlt = vi.fn();
  const pick = createCKBoxImagePicker({
   mount({assets}) { assets.onChoose(selected); return {unmount}; },
   getAlt,
  });
  await expect(pick(new AbortController().signal)).rejects.toThrow("one CKBox selection");
  expect(getAlt).not.toHaveBeenCalled();
  expect(unmount).toHaveBeenCalledOnce();
 });

 it("propagates an extraction error and closes even if cleanup emits close again", async () => {
  const error = new Error("The host could not read alternative text");
  const unmount = vi.fn();
  const pick = createCKBoxImagePicker({
   mount({dialog, assets}) {
    assets.onChoose([asset]);
    return {unmount() { unmount(); dialog.onClose(); }};
   },
   getAlt() { throw error; },
  });
  await expect(pick(new AbortController().signal)).rejects.toBe(error);
  expect(unmount).toHaveBeenCalledOnce();
 });

 it("enforces a bounded URL and a UTF-8 bound for optional alternative text", async () => {
  const mount = (url: string) => ({assets}: CKBoxImagePickerConfiguration) => {
   assets.onChoose([{data: {url}}]);
   return {unmount() {}};
  };
  await expect(createCKBoxImagePicker({mount: mount(originalUrl + "x".repeat(2048))})(new AbortController().signal)).rejects.toThrow("bounded image URL");
  await expect(createCKBoxImagePicker({mount: mount(originalUrl), getAlt: () => "🙂".repeat(1025)})(new AbortController().signal))
   .rejects.toThrow("bounded alternative text");
 });
});

type FinderEvent = Parameters<CKFinderImagePickerInstance["on"]>[0];
type FinderListener = Parameters<CKFinderImagePickerInstance["on"]>[1];

function finderHost() {
 const listeners = new Map<FinderEvent, FinderListener>();
 const finder: Required<CKFinderImagePickerInstance> = {
  on: vi.fn((event, listener) => { listeners.set(event, listener); }),
  off: vi.fn((event, listener) => { if (listeners.get(event) === listener) listeners.delete(event); }),
 };
 const dispose = vi.fn();
 const mount = vi.fn((_configuration: CKFinderImagePickerConfiguration, _onClose: () => void) => dispose);
 const init = () => mount.mock.calls[0]![0].onInit(finder);
 const emit = (event: FinderEvent, payload: unknown) => listeners.get(event)?.(payload);
 return {finder, mount, init, emit, listeners, dispose};
}

describe("createCKFinderImagePicker", () => {
 it("reads one original file from its collection and removes both selection listeners", async () => {
  const host = finderHost();
  const abort = new AbortController();
  const file = {url: originalUrl, getUrl() { return this.url; }};
  const getAlt = vi.fn(() => "Original photograph");
  const pending = createCKFinderImagePicker({mount: host.mount, getAlt})(abort.signal);
  expect(host.mount.mock.calls[0]![0].chooseFiles).toBe(true);
  host.init();
  host.emit("files:choose", {data: {files: {length: 1, toArray: () => [file]}}});
  host.emit("file:choose:resizedImage", {data: {resizedUrl}});
  await expect(pending).resolves.toEqual({url: originalUrl, alt: "Original photograph"});
  expect(getAlt).toHaveBeenCalledExactlyOnceWith(file);
  expect(host.finder.off).toHaveBeenCalledTimes(2);
  expect(host.listeners.size).toBe(0);
  abort.abort();
  host.mount.mock.calls[0]![1]();
  expect(host.dispose).toHaveBeenCalledOnce();
 });

 it("reads the resized-image event including a synchronous callback during mount", async () => {
  const data = {resizedUrl};
  const getAlt = vi.fn(() => "Resized photograph");
  const dispose = vi.fn();
  const finder = {
   on: vi.fn((event: FinderEvent, listener: FinderListener) => {
    if (event === "file:choose:resizedImage") listener({data});
   }),
   off: vi.fn(),
  };
  const pick = createCKFinderImagePicker({
   mount(configuration) { configuration.onInit(finder); return dispose; },
   getAlt,
  });
  await expect(pick(new AbortController().signal)).resolves.toEqual({url: resizedUrl, alt: "Resized photograph"});
  expect(getAlt).toHaveBeenCalledExactlyOnceWith(data);
  expect(finder.off).toHaveBeenCalledTimes(2);
  expect(dispose).toHaveBeenCalledOnce();
 });

 it("deregisters an initialized finder on dismissal", async () => {
  const host = finderHost();
  const pending = createCKFinderImagePicker({mount: host.mount})(new AbortController().signal);
  host.init();
  host.mount.mock.calls[0]![1]();
  await expect(pending).resolves.toBeNull();
  expect(host.listeners.size).toBe(0);
  expect(host.dispose).toHaveBeenCalledOnce();
 });

 it("closes on abort and ignores a late onInit", async () => {
  const host = finderHost();
  const abort = new AbortController();
  const pending = createCKFinderImagePicker({mount: host.mount})(abort.signal);
  abort.abort();
  await expect(pending).rejects.toBe(abort.signal.reason);
  host.init();
  expect(host.finder.on).not.toHaveBeenCalled();
  expect(host.dispose).toHaveBeenCalledOnce();
 });

 it("checks cardinality before extracting any file URL", async () => {
  const host = finderHost();
  const getUrl = vi.fn(() => originalUrl);
  const toArray = vi.fn(() => [{getUrl}, {getUrl}]);
  const pending = createCKFinderImagePicker({mount: host.mount})(new AbortController().signal);
  host.init();
  host.emit("files:choose", {data: {files: {length: 2, toArray}}});
  await expect(pending).rejects.toThrow("one CKFinder selection");
  expect(toArray).not.toHaveBeenCalled();
  expect(getUrl).not.toHaveBeenCalled();
  expect(host.listeners.size).toBe(0);
  expect(host.dispose).toHaveBeenCalledOnce();
 });

 it("rejects a throwing file extractor and unhooks the event handlers", async () => {
  const host = finderHost();
  const error = new Error("CKFinder could not read the file URL");
  const file = {getUrl() { throw error; }};
  const pending = createCKFinderImagePicker({mount: host.mount})(new AbortController().signal);
  host.init();
  host.emit("files:choose", {data: {files: {toArray: () => [file]}}});
  await expect(pending).rejects.toBe(error);
  expect(host.listeners.size).toBe(0);
  expect(host.dispose).toHaveBeenCalledOnce();
 });

 it("needs an explicit base for relative URLs and preserves explicitly absolute destinations", async () => {
  const host = finderHost();
  const pending = createCKFinderImagePicker({mount: host.mount})(new AbortController().signal);
  host.init();
  host.emit("file:choose:resizedImage", {data: {resizedUrl: "/images/resize.png"}});
  await expect(pending).rejects.toThrow("host baseUrl");

  const absolute = finderHost();
  const resolved = createCKFinderImagePicker({mount: absolute.mount, baseUrl: "https://files.example.test/ckfinder/"})(new AbortController().signal);
  absolute.init();
  absolute.emit("file:choose:resizedImage", {data: {resizedUrl}});
  await expect(resolved).resolves.toEqual({url: resizedUrl});
 });

 it("resolves both root-relative and path-relative selections from the host base", async () => {
  const originals = finderHost();
  const chooseOriginal = createCKFinderImagePicker({mount: originals.mount, baseUrl: "https://files.example.test/ckfinder/"});
  const original = chooseOriginal(new AbortController().signal);
  originals.init();
  originals.emit("files:choose", {data: {files: {toArray: () => [{getUrl: () => "/files/photograph.png"}]}}});
  await expect(original).resolves.toEqual({url: "https://files.example.test/files/photograph.png"});

  const resize = finderHost();
  const chooseResized = createCKFinderImagePicker({mount: resize.mount, baseUrl: "https://files.example.test/ckfinder/"});
  const resized = chooseResized(new AbortController().signal);
  resize.init();
  resize.emit("file:choose:resizedImage", {data: {resizedUrl: "files/crop.png"}});
  await expect(resized).resolves.toEqual({url: "https://files.example.test/ckfinder/files/crop.png"});
  expect(() => createCKFinderImagePicker({mount: resize.mount, baseUrl: "//files.example.test/"})).toThrow("HTTPS baseUrl");
 });
});
