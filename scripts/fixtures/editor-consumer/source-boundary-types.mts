/** Small independent types for the installed application lifecycle and persistence routes. */
import type {
  BreditorBrowserEditor, BreditorBrowserEditorOpenResult, BreditorBrowserEditorOptions,
  openBreditorBrowserEditor,
} from "@breditor/browser";
import {
  headingCrossReferenceProfileBootstrapJsonV6, openLocalDocumentEditor, openLocalEditor,
  type LocalDocumentEditor, type LocalDocumentEditorOptions,
  type RichCoreEditor, type RichCrossReferenceDisplay, type RichCrossReferenceIssue,
  type CrashRecoveryOptions, type LocalEditor, type LocalEditorOptions, type LocalInitial, type RecoverableLocalDocumentEditor, type RecoverableLocalEditor,
} from "@breditor/editor";
import type { mountLocalAutosave } from "@breditor/editor/autosave";
import type { SharedEditorSession, SharedEditorSessionOptions, openSharedEditor } from "@breditor/editor/collaboration";
import type { BreditorSharedEditorHandle, BreditorSharedEditorProps } from "@breditor/editor/collaboration/react";
import type { BreditorDocumentEditorHandle, BreditorDocumentEditorProps, BreditorEditorHandle, BreditorEditorProps } from "@breditor/editor/react";
import type { StaticRenderOptions, renderStaticDocument } from "@breditor/editor/static";

export type Assert<T extends true> = T;
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
  ? (<T>() => T extends B ? 1 : 2) extends (<T>() => T extends A ? 1 : 2) ? true : false
  : false;

type BrowserOpen = Assert<Equal<typeof openBreditorBrowserEditor,
  (options: BreditorBrowserEditorOptions) => Promise<BreditorBrowserEditorOpenResult>>>;
type BrowserDispose = Assert<Equal<BreditorBrowserEditor["dispose"], () => void>>;
declare const localOptions: Omit<LocalEditorOptions, "crashRecovery">;
declare const documentOptions: Omit<LocalDocumentEditorOptions, "crashRecovery">;
const local = openLocalEditor(localOptions);
const recovery = openLocalEditor({ ...localOptions, crashRecovery: {} });
const localDocument = openLocalDocumentEditor(documentOptions);
const documentRecovery = openLocalDocumentEditor({ ...documentOptions, crashRecovery: {} });
type LocalOpen = Assert<Equal<typeof local, Promise<LocalEditor>>>;
type LocalRecoveryOpen = Assert<Equal<typeof recovery, Promise<RecoverableLocalEditor>>>;
type LocalDocumentOpen = Assert<Equal<typeof localDocument, Promise<LocalDocumentEditor>>>;
type LocalDocumentRecoveryOpen = Assert<Equal<typeof documentRecovery, Promise<RecoverableLocalDocumentEditor>>>;
type LocalHistoryInitial = Assert<Equal<Extract<LocalInitial, { kind: "checkpoint" | "typingCheckpoint" }>,
  { kind: "checkpoint"; checkpointJson: string } | { kind: "typingCheckpoint"; checkpointJson: string }>>;
type LocalCheckpoint = Assert<Equal<LocalEditor["checkpointJson"], () => string>>;
type HeadingCrossReferenceBootstrap = Assert<Equal<typeof headingCrossReferenceProfileBootstrapJsonV6, string>>;
type HeadingCrossReferenceDisplay = Assert<Equal<RichCrossReferenceDisplay, "text" | "ordinal" | "page" | "relative">>;
type LocalHeadingCapability = Assert<Equal<LocalEditor["supportsCrossReferences"], () => boolean>>;
type LocalDocumentHeadingCapability = Assert<Equal<LocalDocumentEditor["supportsCrossReferences"], () => boolean>>;
type LocalHeadingIssues = Assert<Equal<LocalEditor["crossReferenceIssues"], () => readonly RichCrossReferenceIssue[]>>;
type DocumentHeadingIssues = Assert<Equal<LocalDocumentEditor["crossReferenceIssues"], () => readonly RichCrossReferenceIssue[]>>;
type HostHeadingCapability = Assert<Equal<RichCoreEditor["supportsCrossReferences"], (() => boolean) | undefined>>;
type HostMayOmitHeadingCapability = Assert<Equal<{} extends Pick<RichCoreEditor, "supportsCrossReferences"> ? true : false, true>>;
type LocalAutosaveInput = Assert<Equal<Parameters<Parameters<typeof mountLocalAutosave>[1]["save"]>[0], string>>;
// `openSharedEditor` is overloaded since the shared crash watchdog (#403); the last, plain overload is checked here.
type SharedOpen = Assert<Equal<(...args: Parameters<typeof openSharedEditor>) => ReturnType<typeof openSharedEditor>,
  (options: SharedEditorSessionOptions) => Promise<SharedEditorSession>>>;
type SharedCheckpoint = Assert<Equal<SharedEditorSession["checkpointJson"], () => string>>;
type SharedClose = Assert<Equal<SharedEditorSession["close"], () => Promise<void>>>;
type LocalReactCheckpoint = Assert<Equal<BreditorEditorHandle["checkpointJson"], () => string | null>>;
type LocalReactCrashOption = Assert<Equal<NonNullable<BreditorEditorProps["initialOptions"]>["crashRecovery"], CrashRecoveryOptions | undefined>>;
type DocumentReactCrashOption = Assert<Equal<BreditorDocumentEditorProps["initialOptions"]["crashRecovery"], CrashRecoveryOptions | undefined>>;
type LocalReactEditorHandle = Assert<Equal<ReturnType<BreditorEditorHandle["getEditor"]>, LocalEditor | null>>;
type DocumentReactEditorHandle = Assert<Equal<ReturnType<BreditorDocumentEditorHandle["getEditor"]>, LocalDocumentEditor | null>>;
type LocalReactReady = Assert<Equal<NonNullable<BreditorEditorProps["onReady"]>, (editor: LocalEditor) => void>>;
type DocumentReactReady = Assert<Equal<NonNullable<BreditorDocumentEditorProps["onReady"]>, (editor: LocalDocumentEditor) => void>>;
type SharedReactCheckpoint = Assert<Equal<BreditorSharedEditorHandle["checkpointJson"], () => string | null>>;
type SharedReactRecoveryRequired = Assert<Equal<{} extends Pick<BreditorSharedEditorProps, "onCloseError"> ? true : false, false>>;
type StaticExport = Assert<Equal<typeof renderStaticDocument, (document: unknown, options?: StaticRenderOptions) => string>>;
