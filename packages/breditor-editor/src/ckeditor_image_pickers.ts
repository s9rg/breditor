import type {RichImageUrlPicker} from "@breditor/experimental-rich-content";

type ImageChoice = NonNullable<Awaited<ReturnType<RichImageUrlPicker>>>;
type AlternativeText = (selection: unknown) => string | undefined;
const maxUrlLength = 2048;
const maxAltBytes = 4096;
const explicitScheme = /^[a-z][a-z0-9+.-]*:/iu;
const urlWhitespace = /[\s\u0000-\u001F\u007F]/u;

export interface CKBoxImagePickerConfiguration {
 readonly dialog: {readonly onClose: () => void};
 readonly assets: {readonly onChoose: (assets: unknown) => void};
}

export interface CKBoxImagePickerOptions {
 /** Mount a host-provisioned CKBox dialog with these callbacks and return its `unmount` handle. */
 readonly mount: (configuration: CKBoxImagePickerConfiguration) => {unmount(): void};
 /** Optionally supply alternative text for the selected CKBox asset. */
 readonly getAlt?: AlternativeText;
}

type CKFinderImageEvent = "files:choose" | "file:choose:resizedImage";
type CKFinderImageListener = (event: unknown) => void;

export interface CKFinderImagePickerInstance {
 on(event: CKFinderImageEvent, listener: CKFinderImageListener): void;
 off?(event: CKFinderImageEvent, listener: CKFinderImageListener): void;
}

export interface CKFinderImagePickerConfiguration {
 readonly chooseFiles: true;
 readonly onInit: (finder: CKFinderImagePickerInstance) => void;
}

export interface CKFinderImagePickerOptions {
 /** Wire the dismissal of the host's CKFinder 3 container to `onClose` and return its disposer.
  * The host can mount a widget in its own dialog when its CKFinder opener cannot supply this lifecycle. */
 readonly mount: (configuration: CKFinderImagePickerConfiguration, onClose: () => void) => () => void;
 /** Explicit HTTPS base used to resolve relative file and resized-image URLs. */
 readonly baseUrl?: string;
 /** Optionally supply alternative text from the original File model or the resized-image event data. */
 readonly getAlt?: AlternativeText;
}

type Completion = {selection: ImageChoice | null} | {error: unknown};
interface PickerCallbacks {
 active(): boolean;
 choose(extract: () => ImageChoice): void;
 close(): void;
 fail(error: unknown): void;
}

function picker(mount: (callbacks: PickerCallbacks) => () => void): RichImageUrlPicker {
 let open = false;
 return signal => new Promise<ImageChoice | null>((resolve, reject) => {
  if (signal.aborted) { reject(signal.reason); return; }
  if (open) { reject(new Error("The image picker is already open")); return; }
  open = true;
  let completion: Completion | undefined;
  let dispose: (() => void) | undefined;
  let mounting = true;
  const deliver = (finished: Completion) => {
   // A mounted SDK can emit another close event while it is being removed.
   try { dispose?.(); }
   catch (error) { reject("error" in finished ? finished.error : error); return; }
   finally { open = false; }
   if ("error" in finished) reject(finished.error);
   else resolve(finished.selection);
  };
  const finish = (result: Completion) => {
   if (completion !== undefined) return;
   completion = result;
   signal.removeEventListener("abort", abort);
   if (!mounting) deliver(result);
  };
  const close = () => finish({selection: null});
  const abort = () => finish({error: signal.reason});
  signal.addEventListener("abort", abort, {once: true});
  try {
   dispose = mount({
    active: () => completion === undefined,
    choose(extract) {
     if (completion !== undefined) return;
     try { finish({selection: extract()}); }
     catch (error) { finish({error}); }
    },
    close,
    fail: error => finish({error}),
   });
   if (typeof dispose !== "function") throw new TypeError("The image picker mount needs a disposer");
  } catch (error) {
   if (completion !== undefined && "selection" in completion && completion.selection !== null) completion = {error};
   else finish({error});
  }
  // An SDK may choose or close inside mount, before its disposer is available.
  mounting = false;
  if (completion !== undefined) deliver(completion);
 });
}

function property(value: unknown, key: string): unknown {
 return value !== null && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
}

function onlySelection(value: unknown, provider: string): unknown {
 if (!Array.isArray(value) || value.length !== 1) throw new TypeError(`Expected one ${provider} selection`);
 return value[0];
}

function boundedUrl(value: unknown): string {
 if (typeof value !== "string" || value.length > maxUrlLength || !value.trim()) {
  throw new TypeError("The image picker needs one bounded image URL");
 }
 return value;
}

function choice(value: unknown, selection: unknown, getAlt: AlternativeText | undefined): ImageChoice {
 // Keep the payload bounded. The editor separately checks the URL and admits its raster bytes.
 const url = boundedUrl(value);
 const alt = getAlt?.(selection);
 if (alt !== undefined && (typeof alt !== "string" || alt.length > maxAltBytes ||
     new TextEncoder().encode(alt).length > maxAltBytes)) {
  throw new TypeError("The image picker needs bounded alternative text");
 }
 return Object.freeze(alt === undefined ? {url} : {url, alt});
}

function finderBaseUrl(value: string | undefined): URL | undefined {
 if (value === undefined) return undefined;
 const source = boundedUrl(value).trim();
 if (urlWhitespace.test(source)) throw new TypeError("CKFinder needs an absolute HTTPS baseUrl");
 let url: URL;
 try { url = new URL(source); }
 catch { throw new TypeError("CKFinder needs an absolute HTTPS baseUrl"); }
 if (url.protocol !== "https:" || url.username || url.password || source.includes("#")) {
  throw new TypeError("CKFinder needs an absolute HTTPS baseUrl without credentials or a fragment");
 }
 return url;
}

function finderUrl(value: unknown, base: URL | undefined): string {
 const source = boundedUrl(value);
 const relative = source.trim();
 if (explicitScheme.test(relative)) return source;
 if (base === undefined) throw new TypeError("A relative CKFinder image URL needs a host baseUrl");
 if (urlWhitespace.test(relative)) throw new TypeError("The relative CKFinder image URL contains whitespace");
 return new URL(relative, base).href;
}

/** Adapt CKBox's original asset URL callback to the editor's opted-in image picker. */
export function createCKBoxImagePicker(options: CKBoxImagePickerOptions): RichImageUrlPicker {
 const {mount, getAlt} = options;
 if (typeof mount !== "function") throw new TypeError("Expected a host CKBox mount");
 return picker(({choose, close}) => {
  const handle = mount.call(options, {
   dialog: {onClose: close},
   assets: {onChoose: assets => choose(() => {
    const asset = onlySelection(assets, "CKBox");
    return choice(property(property(asset, "data"), "url"), asset, getAlt);
   })},
  });
  if (typeof handle?.unmount !== "function") throw new TypeError("The CKBox mount needs an unmount handle");
  return () => handle.unmount();
 });
}

function finderOriginalChoice(event: unknown, getAlt: AlternativeText | undefined, base: URL | undefined): ImageChoice {
 const files = property(property(event, "data"), "files");
 const length = property(files, "length");
 if (typeof length === "number" && length !== 1) throw new TypeError("Expected one CKFinder selection");
 const toArray = property(files, "toArray");
 if (typeof toArray !== "function") throw new TypeError("Expected a CKFinder file collection");
 const file = onlySelection(toArray.call(files), "CKFinder");
 const getUrl = property(file, "getUrl");
 if (typeof getUrl !== "function") throw new TypeError("Expected a CKFinder file URL");
 return choice(finderUrl(getUrl.call(file), base), file, getAlt);
}

/** Adapt CKFinder 3's original-file and resized-image selection events. */
export function createCKFinderImagePicker(options: CKFinderImagePickerOptions): RichImageUrlPicker {
 const {mount, getAlt} = options;
 if (typeof mount !== "function") throw new TypeError("Expected a host CKFinder mount");
 const base = finderBaseUrl(options.baseUrl);
 return picker(({active, choose, close, fail}) => {
  const listeners: readonly [CKFinderImageEvent, CKFinderImageListener][] = [
   ["files:choose", event => choose(() => finderOriginalChoice(event, getAlt, base))],
   ["file:choose:resizedImage", event => choose(() => {
    const data = property(event, "data");
    return choice(finderUrl(property(data, "resizedUrl"), base), data, getAlt);
   })],
  ];
  let finder: CKFinderImagePickerInstance | undefined;
  const attached: (readonly [CKFinderImageEvent, CKFinderImageListener])[] = [];
  const dispose = mount.call(options, {
   chooseFiles: true,
   onInit(instance) {
    if (!active() || finder !== undefined) return;
    finder = instance;
    try {
     for (const pair of listeners) {
      if (!active()) break;
      attached.push(pair);
      instance.on(...pair);
     }
    } catch (error) { fail(error); }
   },
  }, close);
  if (typeof dispose !== "function") throw new TypeError("The CKFinder mount needs a disposer");
  return () => {
   try {
    for (const [event, listener] of attached) finder?.off?.(event, listener);
   } finally { dispose(); }
  };
 });
}
