import {
  canonicalFlatListEditorCommandRequest,
  canonicalNestedListEditorCommandRequest,
  flatListEditorDeliveryTokenMatches,
  nestedListEditorDeliveryTokenMatches,
  issueFlatListEditorDeliveryToken,
  issueNestedListEditorDeliveryToken,
  type FlatListEditorCommandRequest,
  type NestedListEditorCommandRequest,
  type FlatListEditorDeliveryToken,
  type NestedListEditorDeliveryToken,
  type FlatListEditorSelectionSync,
  type NestedListEditorSelectionSync,
  canonicalEditorCommandRequest,
  editorDeliveryTokenMatches,
  issueEditorDeliveryAuthority,
  issueEditorDeliveryToken,
  isEngineCommand,
  type EditorDeliveryAuthority,
  type EditorCommandRequest,
  type EditorDeliveryToken,
  type EditorSelectionSync,
  type EngineCommand,
  type EngineCommandRequest,
} from "./editor_command.js";
import {
  compositionDeliveryTokenMatchesOpeningBase,
  compositionDeliveryTokenMatchesSettlement,
  issueCompositionDeliveryToken,
  issueFlatListCompositionDeliveryToken,
  issueNestedListCompositionDeliveryToken,
  flatListCompositionDeliveryTokenMatchesOpeningBase,
  nestedListCompositionDeliveryTokenMatchesOpeningBase,
  flatListCompositionDeliveryTokenMatchesSettlement,
  nestedListCompositionDeliveryTokenMatchesSettlement,
  type FlatListCompositionDeliveryToken,
  type NestedListCompositionDeliveryToken,
  type CompositionDeliveryToken,
} from "./composition_delivery_token.js";
import {
  BreditorDomRenderer,
  isOwnedFlatListRenderedProjection,
  isOwnedNestedListRenderedProjection,
  isOwnedRenderedProjection,
  type DomCompositionLease,
  type FlatListDomCompositionLease,
  type NestedListDomCompositionLease,
  type ProjectionFallbackReason,
  type ProjectionRenderOutcome,
  type RenderedProjection,
} from "./dom_renderer.js";
import { BreditorDomSelectionBridge, BreditorFlatListDomSelectionBridge, BreditorNestedListDomSelectionBridge } from "./dom_selection.js";
import { isOwnedFlatListProjection, flatListProjectionDescriptor, flatListProjectionMatchesProfileGeneration, type FlatListDocumentProjection } from "./flat_list_projection.js";
import { isOwnedNestedListProjection, nestedListProjectionDescriptor, nestedListProjectionMatchesProfileGeneration, type NestedListDocumentProjection } from "./nested_list_projection.js";
import { isOwnedFlatListRangeSelection, type FlatListRangeSelection } from "./flat_list_selection.js";
import { isOwnedNestedListRangeSelection, type NestedListRangeSelection } from "./nested_list_selection.js";
import { isOwnedProjectionUpdate } from "./projection_update.js";
import { isOwnedFlatListProjectionUpdate } from "./flat_list_projection_update.js";
import { isOwnedNestedListProjectionUpdate } from "./nested_list_projection_update.js";
import {
  nativeDocumentDefaultView,
  nativeHtmlHostFacts,
} from "./html_host.js";
import {
  isOwnedProjection,
  projectionProfileDescriptor,
  type BaseDocumentProjection,
} from "./projection.js";
import {
  invalidProjectionPlainTextResult,
  projectPlainText,
  projectFlatListPlainText,
  projectNestedListPlainText,
  unavailableProjectionPlainTextResult,
  type BrowserProjectionPlainTextResult,
  type ProjectionPlainTextReadPort,
} from "./projection_plain_text.js";
import {
  isOwnedBaseRangeSelection,
  type BaseEditorSelection,
  type BaseRangeSelection,
} from "./selection.js";
import {
  consumeSemanticProjectionUpdateWithCleanup,
  consumeFlatListSemanticProjectionUpdateWithCleanup,
  consumeNestedListSemanticProjectionUpdateWithCleanup,
  projectionMatchesProfileGeneration,
  type SemanticProjectionUpdateView,
} from "./wasm_projection_adapter.js";
import {
  consumeSemanticSelectionWithCleanup,
  consumeFlatListSemanticSelectionWithCleanup,
  consumeNestedListSemanticSelectionWithCleanup,
  flatListSemanticRangeSelectionScalars,
  nestedListSemanticRangeSelectionScalars,
  semanticRangeSelectionScalars,
  type SemanticRangeSelectionScalars,
  type SemanticSelectionView,
} from "./wasm_selection_adapter.js";
import { readWasmRepairProjection } from "./wasm_engine_bootstrap.js";
import {
  correlateBrowserActionStatesWithProfileDescriptor,
  consumeWasmActionStates,
  type BrowserActionStateActivation,
  type BrowserActionStateValueStatus,
  type BrowserActionStateReadResult,
  type WasmActionStateReadPort,
  type WasmActionStatesResultView,
} from "./wasm_action_state_adapter.js";
import {
  consumeWasmSessionCheckpoint,
  invalidWasmSessionCheckpointReadResult,
  unavailableWasmSessionCheckpointReadResult,
  type BrowserSessionCheckpointReadResult,
  type WasmSessionCheckpointReadPort,
  type WasmSessionCheckpointStringResultView,
} from "./wasm_session_checkpoint.js";
import {
  consumeWasmDocumentJson,
  documentJsonMatchesProjection,
  documentJsonMatchesFlatListProjection,
  documentJsonMatchesNestedListProjection,
  invalidWasmDocumentJsonReadResult,
  unavailableWasmDocumentJsonReadResult,
  type BrowserDocumentJsonReadResult,
  type WasmDurableJsonContract,
  type WasmDurableMode,
  type WasmDocumentJsonReadPort,
  type WasmDocumentJsonStringResultView,
} from "./wasm_document_json.js";
import {
  browserCompiledProfileDescriptorMatchesGeneration,
  isOwnedBrowserCompiledProfileDescriptor,
  wasmProfileGenerationIsLive,
  wasmViewMatchesProfileGeneration,
  type BrowserCompiledProfileDescriptor,
  type BrowserProfileIntentDescriptor,
  type WasmProfileCorrelatedView,
  type WasmProfileGenerationView,
} from "./wasm_profile_descriptor.js";

const EXPERIMENTAL_BLOCK_PROFILES = import.meta.breditorExperimentalBlockProfiles !== false;

/** Structural subset of the generated opaque observation owned by this adapter. */
export interface WasmCommandObservationView extends WasmProfileCorrelatedView {
  readonly snapshotLineage: string;
  readonly snapshotRevision: string;
  matchesProfileGeneration(generation: WasmProfileGenerationView): boolean;
  free(): void;
}

/** Structural subset of one cloned generated Wasm error. */
export interface WasmCommandErrorView {
  readonly code: string;
  readonly message: string;
  free(): void;
}

/** Structural subset of the generated one-command result. */
export interface WasmCommandResultView extends WasmProfileCorrelatedView {
  readonly status: "committed" | "disabled" | "unchanged" | "error";
  readonly historyGroupClosedBefore: boolean;
  readonly eventKind:
    | "action"
    | "selection"
    | "undo"
    | "redo"
    | "closeHistoryGroup"
    | "clearHistory"
    | undefined;
  readonly disabledActionId: string | undefined;
  readonly disabledReasonCode: string | undefined;
  readonly activation:
    "stateless" | "inactive" | "active" | "mixed" | undefined;
  readonly error: WasmCommandErrorView | undefined;
  matchesProfileGeneration(generation: WasmProfileGenerationView): boolean;
  observation(): WasmCommandObservationView | undefined;
  projectionUpdate(): SemanticProjectionUpdateView | undefined;
  free(): void;
}

/** Structural subset of the generated semantic-intent route result. */
export interface WasmIntentResultView extends WasmProfileCorrelatedView {
  readonly status: "committed" | "blocked" | "unhandled" | "error";
  readonly historyGroupClosedBefore: boolean;
  readonly intentId: string | undefined;
  readonly bindingId: string | undefined;
  readonly actionId: string | undefined;
  readonly bindingPriority: number | undefined;
  readonly blockedReasonCode: string | undefined;
  readonly blockedActivation: BrowserActionStateActivation | undefined;
  readonly blockedValueStatus: BrowserActionStateValueStatus | undefined;
  readonly blockedValueContractName: string | undefined;
  readonly blockedValueContractVersion: number | undefined;
  readonly fallthroughCount: number;
  readonly error: WasmCommandErrorView | undefined;
  matchesProfileGeneration(generation: WasmProfileGenerationView): boolean;
  observation(): WasmCommandObservationView | undefined;
  projectionUpdate(): SemanticProjectionUpdateView | undefined;
  blockedReasonDetailJson(): unknown;
  blockedValueJson(): unknown;
  commitJson(): unknown;
  fallthroughBindingId(index: number): string | undefined;
  fallthroughActionId(index: number): string | undefined;
  fallthroughPriority(index: number): number | undefined;
  fallthroughReasonCode(index: number): string | undefined;
  fallthroughReasonDetailJson(index: number): unknown;
  free(): void;
}

/** Structural subset of the generated selection-read result. */
export interface WasmSelectionResultView extends WasmProfileCorrelatedView {
  readonly status: "selection" | "taken" | "error";
  readonly error: WasmCommandErrorView | undefined;
  matchesProfileGeneration(generation: WasmProfileGenerationView): boolean;
  takeSelection(): SemanticSelectionView | undefined;
  free(): void;
}

/** Structural generated-engine surface used by the atomic browser sequence. */
export interface WasmCommandEngineView extends WasmProfileCorrelatedView {
  matchesProfileGeneration(generation: WasmProfileGenerationView): boolean;
  actionStates(
    expected: WasmCommandObservationView,
  ): WasmActionStatesResultView;
  sessionCheckpointJson(): WasmSessionCheckpointStringResultView;
  documentJson(
    expected: WasmCommandObservationView,
  ): WasmDocumentJsonStringResultView;
  clearSelection(expected: WasmCommandObservationView): WasmCommandResultView;
  setRangeSelection(
    expected: WasmCommandObservationView,
    anchorKind: SemanticRangeSelectionScalars["anchorPointKind"],
    anchorNodeIndex: number,
    anchorOffset: number,
    anchorAffinity: SemanticRangeSelectionScalars["anchorAffinity"],
    focusKind: SemanticRangeSelectionScalars["focusPointKind"],
    focusNodeIndex: number,
    focusOffset: number,
    focusAffinity: SemanticRangeSelectionScalars["focusAffinity"],
  ): WasmCommandResultView;
  selection(expected: WasmCommandObservationView): WasmSelectionResultView;
  executeNoInputAction(
    expected: WasmCommandObservationView,
    actionId: string,
    closeHistoryGroupBefore: boolean,
  ): WasmCommandResultView;
  executeNoInputIntent(
    expected: WasmCommandObservationView,
    intentId: string,
    closeHistoryGroupBefore: boolean,
  ): WasmIntentResultView;
  executeStringAction(
    expected: WasmCommandObservationView,
    actionId: string,
    value: string,
    closeHistoryGroupBefore: boolean,
  ): WasmCommandResultView;
  executeTypedActionJson(
    expected: WasmCommandObservationView,
    actionId: string,
    inputJson: string,
    closeHistoryGroupBefore: boolean,
  ): WasmCommandResultView;
  executeTypedIntentJson(
    expected: WasmCommandObservationView,
    intentId: string,
    inputJson: string,
    closeHistoryGroupBefore: boolean,
  ): WasmIntentResultView;
  undo(
    expected: WasmCommandObservationView,
    closeHistoryGroupBefore: boolean,
  ): WasmCommandResultView;
  redo(
    expected: WasmCommandObservationView,
    closeHistoryGroupBefore: boolean,
  ): WasmCommandResultView;
  closeHistoryGroup(
    expected: WasmCommandObservationView,
  ): WasmCommandResultView;
  /**
   * Optional complete projection read at one exact observation. When present,
   * a live adapter re-reads and revalidates the full projection once after its
   * validator rejected an incremental update, instead of faulting
   * immediately. Engines from browser bootstrap always provide it.
   */
  projection?(expected: WasmCommandObservationView): unknown;
}

/**
 * Counts of live boundary rejections that one independent re-read from the
 * Rust core repaired. A repair is evidence of a browser-engine numeric fault
 * (docs/WEBKIT_FAULT_RECOVERY.md); the editor state after it is fully valid.
 */
export interface WasmBoundaryRepairCounts {
  /** Rejected incremental projection updates replaced by a full re-read. */
  readonly projectionUpdates: number;
  /** Rejected core selections accepted on one re-read. */
  readonly selections: number;
}

/** Stable redacted error copied before generated handles are freed. */
export interface WasmCommandError {
  readonly code: string;
  readonly message: string;
  /** Stale outcomes are never retried or rebound to a fresh observation. */
  readonly stale: boolean;
}

/** Exact successor snapshot copied from a validated non-error observation. */
export interface WasmCommandSnapshot {
  readonly lineage: string;
  readonly revision: string;
}

/** Maximum independent listeners retained by one command adapter. */
export const MAX_WASM_CORE_COMMIT_OBSERVERS = 64;

/** Handle-free fact emitted exactly once for every adopted Rust commit. */
export interface WasmCoreCommit {
  readonly eventKind:
    | "selection"
    | "action"
    | "intent"
    | "undo"
    | "redo"
    | "closeHistoryGroup";
  readonly snapshot: WasmCommandSnapshot;
}

/** Internal capability bundle used by the high-level owner without prototype lookup. */
export interface WasmContentReadPorts {
  readonly sessionCheckpointJson: WasmSessionCheckpointReadPort;
  readonly documentJson: WasmDocumentJsonReadPort;
  readonly plainText: ProjectionPlainTextReadPort;
}

const CONTENT_READ_PORTS = new WeakMap<
  object,
  Readonly<WasmContentReadPorts>
>();
const PROFILE_DESCRIPTORS = new WeakMap<
  object,
  BrowserCompiledProfileDescriptor
>();
const BOUNDARY_REPAIR_PORTS = new WeakMap<
  object,
  () => WasmBoundaryRepairCounts
>();

/**
 * Retrieves the constructor-minted content ports without consulting replaceable
 * public adapter accessors. This helper is intentionally absent from package exports.
 * @internal
 */
export function contentReadPortsForAdapter(
  adapter: BreditorWasmCommandAdapter | BreditorFlatListWasmCommandAdapter | BreditorNestedListWasmCommandAdapter,
): Readonly<WasmContentReadPorts> | undefined {
  return CONTENT_READ_PORTS.get(adapter);
}

/** Reads one constructor-minted adapter's boundary repair counts. @internal */
export function boundaryRepairCountsForAdapter(
  adapter: BreditorWasmCommandAdapter | BreditorFlatListWasmCommandAdapter | BreditorNestedListWasmCommandAdapter,
): WasmBoundaryRepairCounts | undefined {
  return BOUNDARY_REPAIR_PORTS.get(adapter)?.();
}

/** Retrieves the exact descriptor retained by one constructor-minted adapter. @internal */
export function profileDescriptorForAdapter(
  adapter: BreditorWasmCommandAdapter | BreditorFlatListWasmCommandAdapter | BreditorNestedListWasmCommandAdapter,
): BrowserCompiledProfileDescriptor | undefined {
  return PROFILE_DESCRIPTORS.get(adapter);
}

/** Synchronous listener for an adopted commit; failures are contained. */
export type WasmCoreCommitObserver = (commit: WasmCoreCommit) => unknown;

/** Handle-free renderer metadata for one commit-bearing step. */
export interface WasmCommandRenderMetadata {
  readonly mode: ProjectionRenderOutcome["mode"];
  readonly rendererGeneration: bigint;
  readonly fallbackReason?: ProjectionFallbackReason;
}

/** One disabled candidate inspected before an intent route resolved. */
export interface WasmIntentFallthrough {
  readonly bindingId: string;
  readonly actionId: string;
  readonly priority: number;
  readonly reasonCode: string;
}

/** Exact versioned value contract copied from a blocked route indicator. */
export interface WasmIntentBlockedValueContract {
  readonly name: string;
  readonly version: number;
}

/** Normalized step outcome. No generated Wasm handle can escape here. */
export type WasmCommandOutcome =
  | Readonly<{
      status: "committed";
      eventKind: "selection" | "action" | "undo" | "redo" | "closeHistoryGroup";
      snapshot: WasmCommandSnapshot;
      render: WasmCommandRenderMetadata | undefined;
    }>
  | Readonly<{
      status: "committed";
      eventKind: "intent";
      intentId: string;
      bindingId: string;
      actionId: string;
      bindingPriority: number;
      fallthroughs: readonly WasmIntentFallthrough[];
      snapshot: WasmCommandSnapshot;
      render: WasmCommandRenderMetadata | undefined;
    }>
  | Readonly<{
      status: "disabled";
      actionId: string;
      reasonCode: string;
      activation: "stateless" | "inactive" | "active" | "mixed";
      snapshot: WasmCommandSnapshot;
    }>
  | Readonly<{
      status: "blocked";
      intentId: string;
      bindingId: string;
      actionId: string;
      bindingPriority: number;
      reasonCode: string;
      activation: BrowserActionStateActivation;
      blockedValueStatus: BrowserActionStateValueStatus;
      blockedValueContract: WasmIntentBlockedValueContract | undefined;
      fallthroughs: readonly WasmIntentFallthrough[];
      snapshot: WasmCommandSnapshot;
    }>
  | Readonly<{
      status: "unhandled";
      intentId: string;
      fallthroughs: readonly WasmIntentFallthrough[];
      snapshot: WasmCommandSnapshot;
    }>
  | Readonly<{
      /** A typed JSON command was deterministically rejected before mutation. */
      status: "rejected";
      error: WasmCommandError;
      snapshot: WasmCommandSnapshot;
    }>
  | Readonly<{ status: "unchanged"; snapshot: WasmCommandSnapshot }>;

/** Selection prestage result, including an explicit no-DOM preservation path. */
export type WasmCommandSelectionOutcome =
  | WasmCommandOutcome
  | Readonly<{ status: "preserved"; snapshot: WasmCommandSnapshot }>;

/** One request is delivered as selection policy, optional boundary, then command. */
export interface WasmCommandSequenceOutcome<P extends CommandProjection = BaseDocumentProjection> {
  readonly status: "delivered";
  readonly selection: WasmCommandSelectionOutcome;
  readonly boundary: WasmCommandOutcome | undefined;
  /** Equals `selection` for a selection-synchronization-only request. */
  readonly command: WasmCommandOutcome;
  readonly rendered: RenderedProjection<P>;
}

/** Result of an explicit full-render reconciliation attempt. */
export type WasmRenderReconciliationOutcome<P extends CommandProjection = BaseDocumentProjection> =
  | Readonly<{ ok: true; rendered: RenderedProjection<P> }>
  | Readonly<{
      ok: false;
      reason: "adapterUnavailable" | "renderFailed" | "selectionWriteFailed";
    }>;

/**
 * Canonical browser base restored after one composition lease is discarded.
 *
 * No generated Wasm handle escapes this result and no core mutation occurs.
 *
 * @internal
 */
export type WasmCompositionLeaseRestoreOutcome<P extends CommandProjection = BaseDocumentProjection> =
  | Readonly<{
      ok: true;
      rendered: RenderedProjection<P>;
      delivery: WasmCommandDeliveryToken<P>;
      selection: P extends NestedListDocumentProjection ? NestedListRangeSelection : P extends FlatListDocumentProjection ? FlatListRangeSelection : BaseRangeSelection;
    }>
  | Readonly<{
      ok: false;
      reason: "renderFailed" | "selectionWriteFailed";
    }>;

/** Constructor dependencies which must be shared with browser event admission. */
export interface BreditorWasmCommandAdapterOptions {
  /** Durable codec generation selected before any JSON payload is inspected. */
  readonly durableMode?: WasmDurableMode;
  readonly profileGeneration: WasmProfileGenerationView;
  readonly profileDescriptor: BrowserCompiledProfileDescriptor;
  readonly renderer: BreditorDomRenderer;
  readonly rendered: RenderedProjection;
  readonly selectionBridge: BreditorDomSelectionBridge;
}

/** Explicit list adapter dependencies; legacy construction never enables this mode. @internal */
export interface BreditorFlatListWasmCommandAdapterOptions
  extends Omit<BreditorWasmCommandAdapterOptions, "durableMode" | "rendered" | "selectionBridge"> {
  readonly durableMode: "v6";
  readonly rendered: RenderedProjection<FlatListDocumentProjection>;
  readonly selectionBridge: BreditorFlatListDomSelectionBridge;
}

/** Explicit recursive-list adapter; only the V7 codec is admitted. @internal */
export interface BreditorNestedListWasmCommandAdapterOptions
  extends Omit<BreditorWasmCommandAdapterOptions, "durableMode" | "rendered" | "selectionBridge"> {
  readonly durableMode: "v7";
  readonly rendered: RenderedProjection<NestedListDocumentProjection>;
  readonly selectionBridge: BreditorNestedListDomSelectionBridge;
}

type CommandProjection = BaseDocumentProjection | FlatListDocumentProjection | NestedListDocumentProjection;
/** Delivery capability for the exact projection mode; never inferred from JSON. @internal */
export type WasmCommandDeliveryToken<P extends CommandProjection> =
  P extends NestedListDocumentProjection ? NestedListEditorDeliveryToken :
  P extends FlatListDocumentProjection ? FlatListEditorDeliveryToken : EditorDeliveryToken;
type CommandRender = RenderedProjection | RenderedProjection<FlatListDocumentProjection> | RenderedProjection<NestedListDocumentProjection>;
type CommandRequest = EditorCommandRequest | FlatListEditorCommandRequest | NestedListEditorCommandRequest;
type CommandToken = EditorDeliveryToken | FlatListEditorDeliveryToken | NestedListEditorDeliveryToken;
type CommandSelectionSync = EditorSelectionSync | FlatListEditorSelectionSync | NestedListEditorSelectionSync;
type CommandSelection = BaseEditorSelection | FlatListRangeSelection | NestedListRangeSelection;
type CommandBridge = BreditorDomSelectionBridge | BreditorFlatListDomSelectionBridge | BreditorNestedListDomSelectionBridge;

interface ResolvedWasmCommandAdapterOptions
  extends Omit<BreditorWasmCommandAdapterOptions, "durableMode" | "rendered" | "selectionBridge"> {
  readonly rendered: CommandRender;
  readonly selectionBridge: CommandBridge;
  readonly durableMode: WasmDurableMode;
  readonly durableContract: WasmDurableJsonContract;
}

type AdapterState =
  | "live"
  | "composition"
  | "executing"
  | "readingActionState"
  | "readingCheckpoint"
  | "readingContent"
  | "reconcile"
  | "faulted"
  | "disposed";
type ExpectedEventKind =
  | "selection"
  | "action"
  | "undo"
  | "redo"
  | "closeHistoryGroup";

interface ConsumedCommandOutcome {
  readonly outcome: WasmCommandOutcome;
  readonly historyGroupClosedBefore: boolean;
}

interface PreparedSelection {
  readonly kind: "none" | "preserve" | "range";
  readonly scalars?: SemanticRangeSelectionScalars;
}

interface AppliedTransition {
  readonly projection: CommandProjection;
  readonly rendered: CommandRender;
  readonly metadata: WasmCommandRenderMetadata | undefined;
  readonly domFailure: boolean;
}

type AnyCompositionToken = CompositionDeliveryToken | FlatListCompositionDeliveryToken | NestedListCompositionDeliveryToken;
type AnyDomCompositionLease = DomCompositionLease | FlatListDomCompositionLease | NestedListDomCompositionLease;

interface ActiveCompositionLease {
  readonly token: AnyCompositionToken;
  readonly selection: NonNullable<CommandSelection>;
  readonly sessionId: bigint;
  readonly refined: boolean;
  readonly domLease?: AnyDomCompositionLease;
}

/**
 * Observation-, render-, and selection-owning adapter for browser commands.
 *
 * A delivery token authorizes exactly one non-reentrant sequence. The adapter
 * synchronizes the request's already-captured semantic selection, applies any
 * history boundary, executes the command, consumes every Wasm projection
 * update, renders it, and restores the core's resulting selection before a
 * handle-free outcome is returned. Raw projection updates never enter the
 * queue observer or caller.
 */
class WasmCommandAdapterCore<R extends CommandRequest> {
  readonly #flatLists: boolean | "nested";
  readonly #engine: WasmCommandEngineView;
  readonly #engineOwner: WasmCommandEngineView;
  readonly #profileGeneration: WasmProfileGenerationView;
  readonly #profileGenerationCleanup: GeneratedHandleCleanup;
  readonly #profileDescriptor: BrowserCompiledProfileDescriptor;
  readonly #projectionProfile: string | BrowserCompiledProfileDescriptor;
  readonly #durableContract: WasmDurableJsonContract;
  readonly #renderer: BreditorDomRenderer;
  readonly #selectionBridge: CommandBridge;
  readonly #host: HTMLElement;
  readonly #authority = Symbol("breditor-command-adapter");
  readonly #deliveryAuthority: EditorDeliveryAuthority;
  readonly #commandExecutor = (request: R) =>
    this.#execute(request);
  readonly #actionStateReadPort: WasmActionStateReadPort;
  readonly #sessionCheckpointReadPort: WasmSessionCheckpointReadPort;
  readonly #documentJsonReadPort: WasmDocumentJsonReadPort;
  readonly #plainTextReadPort: ProjectionPlainTextReadPort;
  readonly #coreCommitObservers = new Map<symbol, WasmCoreCommitObserver>();
  #observation: WasmCommandObservationView | undefined;
  #observationCleanup: GeneratedHandleCleanup | undefined;
  #snapshot: WasmCommandSnapshot;
  #projection: CommandProjection;
  #rendered: CommandRender;
  #deliveryEpoch = 0n;
  #state: AdapterState = "live";
  #compositionLease: ActiveCompositionLease | undefined;
  #repairedProjectionUpdates = 0;
  #repairedSelections = 0;

  constructor(
    engine: WasmCommandEngineView,
    observation: WasmCommandObservationView,
    options: BreditorWasmCommandAdapterOptions | BreditorFlatListWasmCommandAdapterOptions | BreditorNestedListWasmCommandAdapterOptions,
    flatLists: boolean | "nested",
  ) {
    this.#flatLists = flatLists;
    const profileGeneration = options.profileGeneration;
    if (
      (engine as unknown) === observation ||
      (engine as unknown) === profileGeneration ||
      (observation as unknown) === profileGeneration
    ) {
      throw new TypeError("Wasm command adapter dependencies are invalid");
    }
    const observationRegistry = createGeneratedHandleRegistry();
    if (
      !claimGeneratedHandle(observationRegistry, profileGeneration, [engine]) ||
      !claimGeneratedHandle(observationRegistry, observation, [engine]) ||
      containGeneratedThenable(profileGeneration) ||
      containGeneratedThenable(observation)
    ) {
      throw new TypeError("Wasm command adapter dependencies are invalid");
    }
    const profileGenerationCleanup = transferGeneratedHandle(
      observationRegistry,
      profileGeneration,
    );
    const observationCleanup = transferGeneratedHandle(
      observationRegistry,
      observation,
    );
    if (profileGenerationCleanup === undefined || observationCleanup === undefined) {
      throw new TypeError("Wasm command adapter dependencies are invalid");
    }
    const safeEngine = snapshotEngineView(engine);
    if (safeEngine === null) {
      throw new TypeError("Wasm command engine is invalid");
    }
    const snapshot = readObservationSnapshot(observation);
    const dependencies = snapshotAdapterOptions(options, (EXPERIMENTAL_BLOCK_PROFILES && flatLists));
    if (
      snapshot === null ||
      dependencies === null ||
      !wasmProfileGenerationIsLive(profileGeneration) ||
      !wasmViewMatchesProfileGeneration(engine, profileGeneration) ||
      !wasmViewMatchesProfileGeneration(observation, profileGeneration)
    ) {
      throw new TypeError("Wasm command adapter dependencies are invalid");
    }
    const initialProjection = dependencies.rendered.projection;
    const boundProjectionDescriptor = (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(initialProjection))
      ? nestedListProjectionDescriptor(initialProjection) : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(initialProjection))
      ? flatListProjectionDescriptor(initialProjection) : projectionProfileDescriptor(requireBaseCommandProjection(initialProjection));
    const projectionProfile = boundProjectionDescriptor === dependencies.profileDescriptor
      ? dependencies.profileDescriptor
      : boundProjectionDescriptor === undefined && dependencies.durableMode === "v1"
        ? dependencies.profileDescriptor.schema.fingerprint
        : undefined;
    if (
      projectionProfile === undefined ||
      !(EXPERIMENTAL_BLOCK_PROFILES && flatLists === "nested" ? dependencies.renderer.ownsNestedList(dependencies.rendered) : (EXPERIMENTAL_BLOCK_PROFILES && flatLists) ? dependencies.renderer.ownsFlatList(dependencies.rendered) : dependencies.renderer.owns(dependencies.rendered)) ||
      !commandProjectionMatchesGeneration(
        dependencies.rendered.projection,
        profileGeneration,
      ) ||
      dependencies.rendered.projection.snapshot.lineage !== snapshot.lineage ||
      dependencies.rendered.projection.snapshot.revision !== snapshot.revision
    ) {
      throw new TypeError(
        "initial render does not match the command observation",
      );
    }
    this.#engine = safeEngine;
    this.#engineOwner = engine;
    this.#profileGeneration = profileGeneration;
    this.#profileGenerationCleanup = profileGenerationCleanup;
    this.#profileDescriptor = dependencies.profileDescriptor;
    this.#projectionProfile = projectionProfile;
    this.#durableContract = dependencies.durableContract;
    this.#observation = observation;
    this.#observationCleanup = observationCleanup;
    this.#snapshot = snapshot;
    this.#renderer = dependencies.renderer;
    this.#rendered = dependencies.rendered;
    this.#projection = dependencies.rendered.projection;
    this.#host = dependencies.rendered.host;
    this.#selectionBridge = dependencies.selectionBridge;
    this.#deliveryAuthority = issueEditorDeliveryAuthority((token) =>
      this.#acceptsDeliveryToken(token),
    );
    this.#actionStateReadPort = Object.freeze({
      read: () => this.#readActionStates(),
    });
    this.#sessionCheckpointReadPort = Object.freeze({
      read: () => this.#readSessionCheckpoint(),
    });
    this.#documentJsonReadPort = Object.freeze({
      read: () => this.#readDocumentJson(),
    });
    this.#plainTextReadPort = Object.freeze({
      read: () => this.#readPlainText(),
    });
    CONTENT_READ_PORTS.set(
      this,
      Object.freeze({
        documentJson: this.#documentJsonReadPort,
        sessionCheckpointJson: this.#sessionCheckpointReadPort,
        plainText: this.#plainTextReadPort,
      }),
    );
    PROFILE_DESCRIPTORS.set(this, this.#profileDescriptor);
    BOUNDARY_REPAIR_PORTS.set(this, () => Object.freeze({
      projectionUpdates: this.#repairedProjectionUpdates,
      selections: this.#repairedSelections,
    }));
  }

  /** Exact bridge which event admission must share with this adapter. */
  get selectionBridge(): CommandBridge {
    return this.#selectionBridge;
  }

  /** Opaque live-token authority to inject into browser event admission. */
  get deliveryAuthority(): EditorDeliveryAuthority {
    return this.#deliveryAuthority;
  }

  /** Stable adapter-bound executor for a shared browser command queue. */
  get commandExecutor(): (
    request: R,
  ) => WasmCommandSequenceOutcome<CommandProjection> {
    return this.#commandExecutor;
  }

  /** Handle-free guarded action-state reader bound to this adapter's observation. */
  get actionStateReadPort(): WasmActionStateReadPort {
    return this.#actionStateReadPort;
  }

  /** Handle-free checkpoint reader bound to this adapter's current engine. */
  get sessionCheckpointReadPort(): WasmSessionCheckpointReadPort {
    return this.#sessionCheckpointReadPort;
  }

  /** Exact lossless mode-selected document reader for the current observation. */
  get documentJsonReadPort(): WasmDocumentJsonReadPort {
    return this.#documentJsonReadPort;
  }

  /** DOM-independent plain-text reader bound to the current projection. */
  get plainTextReadPort(): ProjectionPlainTextReadPort {
    return this.#plainTextReadPort;
  }

  /** Current semantic snapshot, including while DOM reconciliation is required. */
  get snapshot(): WasmCommandSnapshot {
    return this.#snapshot;
  }

  /** Current adapter lifecycle. Only `live` can issue normal delivery tokens. */
  get state(): AdapterState {
    return this.#state;
  }

  /**
   * Observes every validated Rust commit at the instant its successor becomes
   * authoritative, independently of later DOM or multi-stage delivery failure.
   * The returned release function is idempotent.
   */
  observeCoreCommits(observer: WasmCoreCommitObserver): () => void {
    if (typeof observer !== "function") {
      throw new TypeError("core commit observer must be callable");
    }
    if (this.#state === "disposed") {
      throw new TypeError("cannot observe a disposed command adapter");
    }
    if (this.#coreCommitObservers.size >= MAX_WASM_CORE_COMMIT_OBSERVERS) {
      throw new RangeError("core commit observer capacity is exhausted");
    }
    const token = Symbol("breditor-core-commit-observer");
    this.#coreCommitObservers.set(token, observer);
    let active = true;
    return Object.freeze((): void => {
      if (!active) return;
      active = false;
      this.#coreCommitObservers.delete(token);
    });
  }

  /** Current render handle; it may be noncanonical while state is `reconcile`. */
  get rendered(): CommandRender {
    return this.#rendered;
  }

  /** Issues one opaque, one-use token for the exact current canonical render. */
  deliveryToken(): CommandToken {
    return this.#deliveryToken();
  }

  #deliveryToken(): CommandToken {
    this.#requireState("live");
    this.#requireObservation();
    if (
      !this.#ownsRender(this.#rendered) ||
      this.#rendered.projection !== this.#projection ||
      this.#projection.snapshot.lineage !== this.#snapshot.lineage ||
      this.#projection.snapshot.revision !== this.#snapshot.revision
    ) {
      throw new TypeError(
        "current render must be restored before token issuance",
      );
    }
    if ((EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(this.#projection)) && (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRenderedProjection(this.#rendered))) {
      return issueNestedListEditorDeliveryToken(this.#projection, this.#rendered, this.#deliveryEpoch, this.#authority);
    }
    if ((EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(this.#projection)) && (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRenderedProjection(this.#rendered))) {
      return issueFlatListEditorDeliveryToken(this.#projection, this.#rendered, this.#deliveryEpoch, this.#authority);
    }
    const {projection, rendered} = this.#baseCompositionDependencies();
    return issueEditorDeliveryToken(
      projection,
      rendered,
      this.#deliveryEpoch,
      this.#authority,
    );
  }

  /** Checks a queued token without refreshing, invoking Wasm, or rebasing it. */
  acceptsDeliveryToken(token: unknown): token is CommandToken {
    return this.#acceptsDeliveryToken(token);
  }

  #acceptsDeliveryToken(token: unknown): token is CommandToken {
    if (this.#state !== "live" || this.#observation === undefined) {
      return false;
    }
    return (
      wasmProfileGenerationIsLive(this.#profileGeneration) &&
      wasmViewMatchesProfileGeneration(this.#engine, this.#profileGeneration) &&
      wasmViewMatchesProfileGeneration(
        this.#observation,
        this.#profileGeneration,
      ) &&
      commandProjectionMatchesGeneration(
        this.#projection,
        this.#profileGeneration,
      ) &&
      this.#tokenMatchesCurrentRender(token) &&
      token.snapshotLineage === this.#snapshot.lineage &&
      token.snapshotRevision === this.#snapshot.revision &&
      this.#ownsRender(this.#rendered)
    );
  }

  #readActionStates(): BrowserActionStateReadResult | undefined {
    if (
      (this.#state !== "live" && this.#state !== "reconcile") ||
      this.#observation === undefined ||
      !wasmProfileGenerationIsLive(this.#profileGeneration) ||
      !wasmViewMatchesProfileGeneration(this.#engine, this.#profileGeneration) ||
      !wasmViewMatchesProfileGeneration(
        this.#observation,
        this.#profileGeneration,
      )
    ) {
      return undefined;
    }
    const observation = this.#observation;
    const expected = this.#snapshot;
    const resumeState = this.#state;
    this.#state = "readingActionState";
    try {
      const result = this.#engine.actionStates(observation);
      return correlateBrowserActionStatesWithProfileDescriptor(
        this.#profileDescriptor,
        consumeWasmActionStates(expected, result, this.#profileGeneration, [
          observation,
          this.#engineOwner,
        ]),
      );
    } catch {
      return undefined;
    } finally {
      if (this.#state === "readingActionState") {
        this.#state = resumeState;
      }
    }
  }

  #readSessionCheckpoint(): BrowserSessionCheckpointReadResult | undefined {
    if (
      this.#state === "faulted" ||
      this.#state === "disposed" ||
      this.#observation === undefined ||
      !wasmProfileGenerationIsLive(this.#profileGeneration) ||
      !wasmViewMatchesProfileGeneration(this.#engine, this.#profileGeneration) ||
      !wasmViewMatchesProfileGeneration(
        this.#observation,
        this.#profileGeneration,
      )
    ) {
      return unavailableWasmSessionCheckpointReadResult();
    }
    if (this.#state !== "live" && this.#state !== "reconcile") {
      return undefined;
    }
    const observation = this.#observation;
    const expected = this.#snapshot;
    const resumeState = this.#state;
    this.#state = "readingCheckpoint";
    try {
      const result = this.#engine.sessionCheckpointJson();
      return consumeWasmSessionCheckpoint(expected, result, [
        observation,
        this.#engineOwner,
        this.#profileGeneration,
      ], this.#durableContract);
    } catch {
      return invalidWasmSessionCheckpointReadResult();
    } finally {
      if (this.#state === "readingCheckpoint") {
        this.#state = resumeState;
      }
    }
  }

  #readDocumentJson(): BrowserDocumentJsonReadResult | undefined {
    if (
      this.#state === "faulted" ||
      this.#state === "disposed" ||
      this.#observation === undefined ||
      !wasmProfileGenerationIsLive(this.#profileGeneration) ||
      !wasmViewMatchesProfileGeneration(this.#engine, this.#profileGeneration) ||
      !wasmViewMatchesProfileGeneration(
        this.#observation,
        this.#profileGeneration,
      )
    ) {
      return unavailableWasmDocumentJsonReadResult();
    }
    if (this.#state !== "live" && this.#state !== "reconcile") {
      return undefined;
    }
    const observation = this.#observation;
    const expected = this.#snapshot;
    const resumeState = this.#state;
    this.#state = "readingContent";
    try {
      const result = this.#engine.documentJson(observation);
      const consumed = consumeWasmDocumentJson(expected, result, [
        observation,
        this.#engineOwner,
        this.#profileGeneration,
      ], this.#durableContract);
      return consumed.ok &&
        !((EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(this.#projection))
          ? documentJsonMatchesNestedListProjection(consumed.document.documentJson, this.#projection, this.#durableContract)
          : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(this.#projection))
          ? documentJsonMatchesFlatListProjection(consumed.document.documentJson, this.#projection, this.#durableContract)
          : documentJsonMatchesProjection(consumed.document.documentJson, requireBaseCommandProjection(this.#projection), this.#durableContract))
        ? invalidWasmDocumentJsonReadResult()
        : consumed;
    } catch {
      return invalidWasmDocumentJsonReadResult();
    } finally {
      if (this.#state === "readingContent") {
        this.#state = resumeState;
      }
    }
  }

  #readPlainText(): BrowserProjectionPlainTextResult | undefined {
    if (
      this.#state === "faulted" ||
      this.#state === "disposed" ||
      this.#observation === undefined ||
      !wasmProfileGenerationIsLive(this.#profileGeneration) ||
      !wasmViewMatchesProfileGeneration(this.#engine, this.#profileGeneration) ||
      !wasmViewMatchesProfileGeneration(
        this.#observation,
        this.#profileGeneration,
      ) ||
      !commandProjectionMatchesGeneration(
        this.#projection,
        this.#profileGeneration,
      )
    ) {
      return unavailableProjectionPlainTextResult();
    }
    if (this.#state !== "live" && this.#state !== "reconcile") {
      return undefined;
    }
    const resumeState = this.#state;
    this.#state = "readingContent";
    try {
      return (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(this.#projection))
        ? projectNestedListPlainText(this.#projection) : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(this.#projection))
        ? projectFlatListPlainText(this.#projection) : projectPlainText(requireBaseCommandProjection(this.#projection));
    } catch {
      return invalidProjectionPlainTextResult();
    } finally {
      if (this.#state === "readingContent") {
        this.#state = resumeState;
      }
    }
  }

  /**
   * Suspends ordinary delivery and opens one exact browser composition lease.
   *
   * The caller must invoke this synchronously while the supplied normal token,
   * render, host, and semantic selection still describe the canonical DOM.
   * No generated Wasm call or core mutation occurs.
   *
   * @internal
   */
  beginCompositionLease(
    delivery: CommandToken,
    selection: NonNullable<CommandSelection>,
    sessionId: bigint,
  ): AnyCompositionToken {
    this.#requireState("live");
    this.#requireObservation();
    if (
      !(EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" ? (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRangeSelection(selection)) : (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) ? (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRangeSelection(selection)) : isOwnedBaseRangeSelection(selection)) ||
      selection.projection !== this.#projection ||
      !isNonzeroU64(sessionId) ||
      !hostIsConnected(this.#host) ||
      !this.#acceptsDeliveryToken(delivery)
    ) {
      throw new TypeError("composition lease base is invalid or stale");
    }

    const leaseEpoch = this.#deliveryEpoch + 1n;
    const token = this.#issueCompositionToken(selection, leaseEpoch, sessionId);
    this.#deliveryEpoch = leaseEpoch;
    this.#compositionLease = Object.freeze({
      token,
      selection,
      sessionId,
      refined: false,
    });
    this.#state = "composition";
    return token;
  }

  /**
   * Replaces the lease's start range once, before native DOM mutation begins.
   *
   * The old token becomes stale by adapter-owned identity even though its
   * immutable diagnostic fields remain readable.
   *
   * @internal
   */
  refineCompositionLease(
    token: AnyCompositionToken,
    selection: NonNullable<CommandSelection>,
  ): AnyCompositionToken {
    this.#requireState("composition");
    const lease = this.#requireCompositionLease(token);
    if (
      lease.refined ||
      !(EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" ? (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRangeSelection(selection)) : (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) ? (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRangeSelection(selection)) : isOwnedBaseRangeSelection(selection)) ||
      selection.projection !== this.#projection ||
      !(EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" ? nestedListCompositionDeliveryTokenMatchesOpeningBase : (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) ? flatListCompositionDeliveryTokenMatchesOpeningBase : compositionDeliveryTokenMatchesOpeningBase)(
        token,
        this.#projection,
        this.#rendered,
        lease.selection,
        this.#deliveryEpoch,
        lease.sessionId,
        this.#authority,
      )
    ) {
      throw new TypeError("composition lease cannot be refined");
    }

    const replacement = this.#issueCompositionToken(selection, this.#deliveryEpoch, lease.sessionId);
    this.#compositionLease = Object.freeze({
      token: replacement,
      selection,
      sessionId: lease.sessionId,
      refined: true,
    });
    return replacement;
  }

  /**
   * Yields the exact canonical render to native IME mutation.
   *
   * The renderer capability stays private inside this adapter. A successful
   * call deliberately makes the public render non-current until settlement.
   * A renderer refusal spends the lease and enters reconciliation.
   *
   * @internal
   */
  openCompositionDomLease(token: AnyCompositionToken): boolean {
    const rendered = this.#rendered;
    this.#requireState("composition");
    const lease = this.#requireCompositionLease(token);
    if (
      lease.domLease !== undefined ||
      !(EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" ? nestedListCompositionDeliveryTokenMatchesOpeningBase : (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) ? flatListCompositionDeliveryTokenMatchesOpeningBase : compositionDeliveryTokenMatchesOpeningBase)(
        token,
        this.#projection,
        this.#rendered,
        lease.selection,
        this.#deliveryEpoch,
        lease.sessionId,
        this.#authority,
      )
    ) {
      throw new TypeError("composition DOM lease cannot be opened");
    }

    let domLease: AnyDomCompositionLease | null = null;
    let ownsDomLease = false;
    try {
      domLease = (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRenderedProjection(rendered))
        ? this.#renderer.beginNestedListCompositionDomLease(rendered) : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRenderedProjection(rendered))
        ? this.#renderer.beginFlatListCompositionDomLease(rendered)
        : isOwnedRenderedProjection(rendered) ? this.#renderer.beginCompositionDomLease(rendered) : null;
      ownsDomLease =
        domLease !== null &&
        this.#ownsCompositionDomLease(domLease);
    } catch {
      ownsDomLease = false;
    }
    if (domLease === null || !ownsDomLease) {
      if (domLease !== null) {
        try {
          this.#discardDomLease(domLease);
        } catch {
          // The renderer refused ownership; adapter recovery remains explicit.
        }
      }
      this.#compositionLease = undefined;
      this.#deliveryEpoch += 1n;
      this.#state = "reconcile";
      return false;
    }

    this.#compositionLease = Object.freeze({ ...lease, domLease });
    return true;
  }

  /**
   * Spends one composition lease and restores its authoritative browser base.
   *
   * Native DOM drift is discarded by a full render. The captured semantic
   * selection is restored directly; this method deliberately makes no Wasm
   * call and does not synchronize or otherwise mutate the Rust core.
   *
   * @internal
   */
  restoreCompositionLease(
    token: AnyCompositionToken,
  ): WasmCompositionLeaseRestoreOutcome<CommandProjection> {
    return this.#restoreCompositionLease(token);
  }

  #restoreCompositionLease(
    token: AnyCompositionToken,
  ): WasmCompositionLeaseRestoreOutcome<CommandProjection> {
    this.#requireState("composition");
    const lease = this.#requireCompositionLease(token);
    if (
      !(EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" ? nestedListCompositionDeliveryTokenMatchesSettlement : (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) ? flatListCompositionDeliveryTokenMatchesSettlement : compositionDeliveryTokenMatchesSettlement)(
        token,
        this.#projection,
        this.#rendered,
        lease.selection,
        this.#deliveryEpoch,
        lease.sessionId,
        this.#authority,
      ) ||
      (lease.domLease === undefined
        ? !(EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" ? nestedListCompositionDeliveryTokenMatchesOpeningBase : (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) ? flatListCompositionDeliveryTokenMatchesOpeningBase : compositionDeliveryTokenMatchesOpeningBase)(
            token,
            this.#projection,
            this.#rendered,
            lease.selection,
            this.#deliveryEpoch,
            lease.sessionId,
            this.#authority,
          )
        : !this.#ownsCompositionDomLease(lease.domLease))
    ) {
      throw new TypeError("composition lease token is stale or foreign");
    }

    return this.#finishCompositionLease(
      lease,
      lease.domLease === undefined ? "canonicalFull" : "rendererLease",
    );
  }

  /**
   * Recovers an exact active composition after strict renderer proof is lost.
   *
   * This is a fail-safe path for superseded or released render ownership. It
   * trusts only the adapter's current token identity and its retained owned
   * semantic base. Callers must try strict restoration first.
   *
   * @internal
   */
  recoverCompositionLease(
    token: AnyCompositionToken,
  ): WasmCompositionLeaseRestoreOutcome<CommandProjection> {
    return this.#recoverCompositionLease(token);
  }

  #recoverCompositionLease(
    token: AnyCompositionToken,
  ): WasmCompositionLeaseRestoreOutcome<CommandProjection> {
    this.#requireState("composition");
    const lease = this.#requireCompositionLease(token);
    if (
      !isNonzeroU64(lease.sessionId) ||
      token.sessionId !== lease.sessionId ||
      !(EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" ? (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(this.#projection)) : (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) ? (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(this.#projection)) : isOwnedProjection(this.#projection)) ||
      token.projection !== this.#projection ||
      !(EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" ? (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRangeSelection(lease.selection)) : (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) ? (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRangeSelection(lease.selection)) : isOwnedBaseRangeSelection(lease.selection)) ||
      lease.selection.projection !== this.#projection ||
      token.selection !== lease.selection
    ) {
      throw new TypeError("composition recovery base is invalid");
    }

    return this.#finishCompositionLease(lease, "recoveryFull");
  }

  #finishCompositionLease(
    lease: ActiveCompositionLease,
    strategy: "canonicalFull" | "rendererLease" | "recoveryFull",
  ): WasmCompositionLeaseRestoreOutcome<CommandProjection> {
    const projection = this.#projection;
    // Spend identity and epoch before the first DOM effect. A failed restore is
    // recovered through the ordinary reconciliation path, never token replay.
    this.#compositionLease = undefined;
    this.#deliveryEpoch += 1n;
    this.#state = "executing";

    let rendered: ReturnType<BreditorDomRenderer["render"] | BreditorDomRenderer["renderFlatList"] | BreditorDomRenderer["renderNestedList"]>;
    try {
      if (strategy === "recoveryFull") {
        this.#discardCompositionDomLease(lease);
      }
      if (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(projection)) {
        rendered = strategy === "rendererLease" && lease.domLease !== undefined
          ? this.#renderer.restoreNestedListCompositionDomLease(lease.domLease as NestedListDomCompositionLease, projection)
          : this.#renderer.renderNestedList(this.#host, projection);
      } else if (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(projection)) {
        rendered = strategy === "rendererLease" && lease.domLease !== undefined
          ? this.#renderer.restoreFlatListCompositionDomLease(lease.domLease as FlatListDomCompositionLease, projection)
          : this.#renderer.renderFlatList(this.#host, projection);
      } else {
        rendered = strategy === "rendererLease" && lease.domLease !== undefined
          ? this.#renderer.restoreCompositionDomLease(lease.domLease as DomCompositionLease, requireBaseCommandProjection(projection))
          : this.#renderer.render(this.#host, requireBaseCommandProjection(projection));
      }
    } catch {
      this.#discardCompositionDomLease(lease);
      this.#state = "reconcile";
      return compositionRestoreFailure("renderFailed");
    }
    if (!rendered.ok) {
      this.#discardCompositionDomLease(lease);
      this.#state = "reconcile";
      return compositionRestoreFailure("renderFailed");
    }
    this.#rendered = rendered.value.rendered;

    let selectionWritten = false;
    try {
      selectionWritten = this.#writeSelection(this.#rendered, lease.selection);
    } catch {
      selectionWritten = false;
    }
    if (!selectionWritten) {
      this.#state = "reconcile";
      return compositionRestoreFailure("selectionWriteFailed");
    }

    this.#state = "live";
    let delivery: CommandToken;
    try {
      delivery = this.#deliveryToken();
    } catch {
      this.#state = "reconcile";
      return compositionRestoreFailure("renderFailed");
    }
    return Object.freeze({
      ok: true,
      rendered: this.#rendered,
      delivery,
      selection: lease.selection,
    });
  }

  /**
   * Serializes selection sync, one Rust-atomic history/command step, and render.
   *
   * Selection synchronization remains a separately published prestage. A
   * requested history close and the following action, intent, undo, or redo
   * are checkpoint-admitted and published together by Rust.
   */
  execute(request: R): WasmCommandSequenceOutcome<CommandProjection> {
    return this.#execute(request);
  }

  #execute(request: CommandRequest): WasmCommandSequenceOutcome<CommandProjection> {
    this.#requireState("live");
    const canonical = EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" ? canonicalNestedListEditorCommandRequest(request) : (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) ? canonicalFlatListEditorCommandRequest(request) : canonicalEditorCommandRequest(request);
    if (canonical === null || !isEngineCommand(canonical.command)) {
      throw new TypeError("request is not an exact executable engine command");
    }
    const engineRequest = canonical;
    if (!this.#acceptsDeliveryToken(engineRequest.delivery)) {
      throw new TypeError("command delivery token is stale or foreign");
    }
    const selection = prepareSelection(engineRequest.selection);
    if (selection === null) {
      throw new TypeError("command selection could not be converted exactly");
    }

    // Spend the capability before any generated call. Structured rejection
    // cannot make the same queued intent replayable.
    this.#deliveryEpoch += 1n;
    this.#state = "executing";
    try {
      const selectionOutcome: WasmCommandSelectionOutcome =
        selection.kind === "preserve"
          ? Object.freeze({ status: "preserved", snapshot: this.#snapshot })
          : this.#executeSelection(selection);
      if (
        selection.kind !== "preserve" &&
        selectionOutcome.status === "unchanged"
      ) {
        this.#installRequestedSelection(engineRequest.selection);
      }

      if (engineRequest.command.kind === "selection") {
        if (selectionOutcome.status === "preserved") {
          throw new TypeError(
            "selection-only delivery cannot preserve selection",
          );
        }
        this.#state = "live";
        return Object.freeze({
          status: "delivered",
          selection: selectionOutcome,
          boundary: undefined,
          command: selectionOutcome,
          rendered: this.#rendered,
        });
      }

      const closeBefore = engineRequest.requirements.history === "closeBefore";
      const boundarySnapshot = this.#snapshot;
      const consumed = engineRequest.command.kind === "intent"
        ? this.#executeIntent(engineRequest.command, closeBefore)
        : this.#executeOneWithBoundary(
            (expected) =>
              invokeEngineCommand(
                this.#engine,
                expected,
                engineRequest.command,
                closeBefore,
              ),
            expectedEventKind(engineRequest.command),
            engineRequest.command.kind === "action"
              ? engineRequest.command.actionId
              : undefined,
            closeBefore,
            engineRequest.command.kind === "action" &&
              engineRequest.command.input.kind === "json",
          );
      const command = consumed.outcome;
      if (command.status === "rejected") {
        this.#state = "live";
        return Object.freeze({
          status: "delivered",
          selection: selectionOutcome,
          boundary: undefined,
          command,
          rendered: this.#rendered,
        });
      }
      const boundary = closeBefore
        ? historyBoundaryOutcome(
            consumed.historyGroupClosedBefore,
            boundarySnapshot,
          )
        : undefined;
      this.#state = "live";
      return Object.freeze({
        status: "delivered",
        selection: selectionOutcome,
        boundary,
        command,
        rendered: this.#rendered,
      });
    } catch (error) {
      if (this.#state === "executing") {
        this.#state =
          error instanceof KnownCommandRejection && !error.stale
            ? "live"
            : "faulted";
      }
      throw error;
    }
  }

  /** Reinstalls the current core selection without replacing canonical DOM or mutating history. @internal */
  restoreCanonicalSelection(): boolean {
    if (this.#state !== "live") return false;
    const observation = this.#requireObservation();
    this.#state = "executing";
    try {
      if (!this.#ownsRender(this.#rendered) || !this.#rendered.validateCanonicalDom()) {
        this.#state = "reconcile";
        return false;
      }
      if (!this.#readAndWriteCurrentSelection(observation, this.#rendered)) {
        this.#state = "reconcile";
        return false;
      }
      this.#state = "live";
      return true;
    } catch (error) {
      this.#state = "faulted";
      throw error;
    }
  }

  /**
   * Full-renders the retained authoritative projection and restores core selection.
   *
   * This is the explicit recovery path for valid post-publication DOM failures
   * and for intentionally invalidated composition DOM. Malformed/uncertain
   * command results remain permanently faulted and cannot use this path.
   */
  restoreCanonicalRender(): WasmRenderReconciliationOutcome<CommandProjection> {
    if (this.#state !== "live" && this.#state !== "reconcile") {
      return Object.freeze({ ok: false, reason: "adapterUnavailable" });
    }
    const observation = this.#requireObservation();
    this.#state = "executing";
    try {
      const rendered = (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(this.#projection))
        ? this.#renderer.renderNestedList(this.#host, this.#projection) : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(this.#projection))
        ? this.#renderer.renderFlatList(this.#host, this.#projection)
        : this.#renderer.render(this.#host, requireBaseCommandProjection(this.#projection));
      if (!rendered.ok) {
        this.#state = "reconcile";
        return Object.freeze({ ok: false, reason: "renderFailed" });
      }
      this.#rendered = rendered.value.rendered;
      if (!this.#readAndWriteCurrentSelection(observation, this.#rendered)) {
        this.#state = "reconcile";
        return Object.freeze({ ok: false, reason: "selectionWriteFailed" });
      }
      this.#state = "live";
      return Object.freeze({ ok: true, rendered: this.#rendered });
    } catch (error) {
      this.#state = "faulted";
      throw error;
    }
  }

  /** Releases the current observation and render authority exactly once. */
  dispose(): void {
    if (
      this.#state === "executing" ||
      this.#state === "readingActionState" ||
      this.#state === "readingCheckpoint" ||
      this.#state === "readingContent"
    ) {
      throw new TypeError("cannot dispose a command adapter during delivery");
    }
    if (this.#state === "disposed") {
      return;
    }
    let failed = false;
    let firstFailure: unknown;
    if (this.#state === "composition") {
      const lease = this.#compositionLease;
      const token = this.#compositionLease?.token;
      try {
        if (token === undefined) {
          throw new TypeError("composition lease ownership is unavailable");
        }
        let restored: WasmCompositionLeaseRestoreOutcome<CommandProjection>;
        try {
          restored = this.#restoreCompositionLease(token);
        } catch {
          restored = this.#recoverCompositionLease(token);
        }
        if (!restored.ok) {
          throw new TypeError(`composition disposal ${restored.reason}`);
        }
      } catch (error) {
        failed = true;
        firstFailure = error;
        if (lease !== undefined) {
          this.#discardCompositionDomLease(lease);
        }
      }
    }
    const observationCleanup = this.#observationCleanup;
    this.#observation = undefined;
    this.#observationCleanup = undefined;
    this.#compositionLease = undefined;
    this.#state = "disposed";
    this.#coreCommitObservers.clear();
    try {
      if (this.#ownsRender(this.#rendered)) {
        this.#releaseRender(this.#rendered);
      }
    } catch (error) {
      if (!failed) {
        failed = true;
        firstFailure = error;
      }
    }
    if (observationCleanup !== undefined) {
      const released = runGeneratedHandleCleanup(observationCleanup);
      if (!released.ok && !failed) {
        failed = true;
        firstFailure = released.error;
      }
    }
    const generationRelease = runGeneratedHandleCleanup(
      this.#profileGenerationCleanup,
    );
    if (!generationRelease.ok && !failed) {
      failed = true;
      firstFailure = generationRelease.error;
    }
    if (failed) {
      throw firstFailure;
    }
  }

  #executeSelection(selection: PreparedSelection): WasmCommandOutcome {
    if (selection.kind === "preserve") {
      throw new TypeError("preserved selection cannot be synchronized");
    }
    return this.#executeOne(
      (expected) =>
        selection.kind === "none"
          ? this.#engine.clearSelection(expected)
          : invokeSetRangeSelection(
              this.#engine,
              expected,
              selection.scalars as SemanticRangeSelectionScalars,
            ),
      "selection",
    );
  }

  #executeOne(
    invoke: (expected: WasmCommandObservationView) => WasmCommandResultView,
    expectedKind: ExpectedEventKind,
    expectedActionId?: string,
    containTypedRejection = false,
  ): WasmCommandOutcome {
    return this.#executeOneWithBoundary(
      invoke,
      expectedKind,
      expectedActionId,
      false,
      containTypedRejection,
    ).outcome;
  }

  #executeOneWithBoundary(
    invoke: (expected: WasmCommandObservationView) => WasmCommandResultView,
    expectedKind: ExpectedEventKind,
    expectedActionId: string | undefined,
    historyBoundaryRequested: boolean,
    containTypedRejection: boolean,
  ): ConsumedCommandOutcome {
    const observation = this.#requireObservation();
    const result = invoke(observation);
    return this.#consumeResult(
      result,
      expectedKind,
      expectedActionId,
      historyBoundaryRequested,
      containTypedRejection,
    );
  }

  #executeIntent(
    command: Extract<EngineCommand, { readonly kind: "intent" }>,
    historyBoundaryRequested: boolean,
  ): ConsumedCommandOutcome {
    const declaration = declaredIntent(
      this.#profileDescriptor,
      command.intentId,
    );
    if (
      declaration === undefined ||
      declaration.input.kind !== (command.input.kind === "none" ? "none" : "typed")
    ) {
      throw new TypeError(
        "intent command input does not match its compiled contract",
      );
    }
    const observation = this.#requireObservation();
    const result = command.input.kind === "none"
      ? this.#engine.executeNoInputIntent(
          observation,
          command.intentId,
          historyBoundaryRequested,
        )
      : this.#engine.executeTypedIntentJson(
          observation,
          command.intentId,
          command.input.value,
          historyBoundaryRequested,
        );
    return this.#consumeIntentResult(
      result,
      declaration,
      historyBoundaryRequested,
      command.input.kind === "json",
    );
  }

  #consumeResult(
    result: WasmCommandResultView,
    expectedKind: ExpectedEventKind,
    expectedActionId: string | undefined,
    historyBoundaryRequested: boolean,
    containTypedRejection: boolean,
  ): ConsumedCommandOutcome {
    const previous = this.#requireObservation();
    const boundarySnapshot = this.#snapshot;
    if (
      (result as unknown) === previous ||
      (result as unknown) === this.#engineOwner ||
      (result as unknown) === this.#profileGeneration
    ) {
      throw new TypeError("Wasm command result handle is invalid or aliased");
    }
    const owned = createGeneratedHandleRegistry();
    const resultClaimed = claimGeneratedHandle(owned, result, [
      previous,
      this.#engineOwner,
      this.#profileGeneration,
    ]);
    const resultAsynchronous = containGeneratedThenable(result);
    if (
      !resultClaimed ||
      resultAsynchronous ||
      !isCommandResultView(result) ||
      !wasmViewMatchesProfileGeneration(result, this.#profileGeneration)
    ) {
      const cleanup = releaseGeneratedHandles(owned);
      if (!cleanup.ok) throw cleanup.error;
      throw new TypeError(
        resultAsynchronous
          ? "Wasm command result handle is asynchronous"
          : "Wasm command result handle is invalid or aliased",
      );
    }

    const protectedHandles = [
      previous,
      this.#engineOwner,
      this.#profileGeneration,
    ] as const;
    let errorView: WasmCommandErrorView | undefined;
    let copiedError: WasmCommandError | null | undefined;
    let successor: WasmCommandObservationView | undefined;
    let nextSnapshot: WasmCommandSnapshot | null | undefined;
    let updateView: SemanticProjectionUpdateView | undefined;
    try {
      const status = result.status;
      const historyGroupClosedBefore = result.historyGroupClosedBefore;
      const eventKind = result.eventKind;
      const disabledActionId = result.disabledActionId;
      const disabledReasonCode = result.disabledReasonCode;
      const activation = result.activation;
      if (!generatedScalarsAreSynchronous([
        status,
        historyGroupClosedBefore,
        eventKind,
        disabledActionId,
        disabledReasonCode,
        activation,
      ])) {
        throw new TypeError("Wasm command result scalars are asynchronous");
      }
      if (
        typeof historyGroupClosedBefore !== "boolean" ||
        (historyGroupClosedBefore && !historyBoundaryRequested)
      ) {
        throw new TypeError("Wasm command history-boundary result is invalid");
      }
      errorView = result.error;
      if (errorView !== undefined) {
        claimSynchronousGeneratedHandle(owned, errorView, protectedHandles);
        copiedError = readError(errorView);
      }
      successor = result.observation();
      if (successor !== undefined) {
        claimSynchronousGeneratedHandle(owned, successor, protectedHandles);
        nextSnapshot = wasmViewMatchesProfileGeneration(
          successor,
          this.#profileGeneration,
        )
          ? readObservationSnapshot(successor)
          : null;
      }
      updateView = result.projectionUpdate();
      if (updateView !== undefined) {
        claimSynchronousGeneratedHandle(owned, updateView, protectedHandles);
        if (!wasmViewMatchesProfileGeneration(updateView, this.#profileGeneration)) {
          throw new TypeError("Wasm projection update has the wrong profile generation");
        }
      }

      if (status === "error") {
        if (
          historyGroupClosedBefore ||
          eventKind !== undefined ||
          disabledActionId !== undefined ||
          disabledReasonCode !== undefined ||
          activation !== undefined ||
          successor !== undefined ||
          updateView !== undefined ||
          errorView === undefined
        ) {
          throw new TypeError("Wasm error result violated its exact shape");
        }
        if (copiedError === null || copiedError === undefined) {
          throw new TypeError("Wasm command error is invalid");
        }
        const cleanup = releaseGeneratedHandles(owned);
        if (!cleanup.ok) throw cleanup.error;
        if (copiedError.stale) {
          this.#state = "faulted";
        }
        if (containTypedRejection) {
          if (typedPreflightErrorIsDeterministicRejection(copiedError)) {
            return Object.freeze({
              outcome: Object.freeze({
                status: "rejected",
                error: copiedError,
                snapshot: this.#snapshot,
              }),
              historyGroupClosedBefore: false,
            });
          }
          this.#state = "faulted";
          throw new TypeError(
            "Wasm typed action contradicted its compiled input contract",
          );
        }
        throw new KnownCommandRejection(copiedError);
      }

      if (errorView !== undefined || successor === undefined) {
        throw new TypeError("Wasm non-error result violated its exact shape");
      }
      if (nextSnapshot === null) {
        throw new TypeError("Wasm successor observation is invalid");
      }
      if (nextSnapshot === undefined) {
        throw new TypeError("Wasm successor observation is unavailable");
      }
      let transition: AppliedTransition = Object.freeze({
        projection: this.#projection,
        rendered: this.#rendered,
        metadata: undefined,
        domFailure: false,
      });
      let outcome: WasmCommandOutcome;

      if (status === "committed") {
        if (
          eventKind !== expectedKind ||
          disabledActionId !== undefined ||
          disabledReasonCode !== undefined ||
          activation !== undefined ||
          !committedSuccessorIsExact(this.#snapshot, nextSnapshot, expectedKind)
        ) {
          throw new TypeError(
            "Wasm committed result violated its correlation contract",
          );
        }
        if (expectedKind === "closeHistoryGroup") {
          if (updateView !== undefined) {
            throw new TypeError(
              "history-only commit exposed a projection update",
            );
          }
        } else {
          if (updateView === undefined) {
            throw new TypeError(
              "commit-bearing result omitted its projection update",
            );
          }
          const ownedUpdate = updateView;
          const updateCleanup = transferGeneratedHandle(owned, ownedUpdate);
          if (updateCleanup === undefined) {
            throw new TypeError(
              "Wasm projection update ownership is unavailable",
            );
          }
          updateView = undefined;
          transition = this.#consumeAndRenderUpdate(
            ownedUpdate,
            updateCleanup,
            successor,
            nextSnapshot,
            [
              previous,
              result,
              successor,
              this.#engineOwner,
              this.#profileGeneration,
            ],
          );
        }
        outcome = Object.freeze({
          status,
          eventKind: expectedKind,
          snapshot: nextSnapshot,
          render: transition.metadata,
        });
      } else if (status === "disabled") {
        if (
          expectedKind !== "action" ||
          eventKind !== undefined ||
          typeof disabledActionId !== "string" ||
          disabledActionId !== expectedActionId ||
          !isQualifiedName(disabledActionId) ||
          typeof disabledReasonCode !== "string" ||
          !isQualifiedName(disabledReasonCode) ||
          !isActivation(activation) ||
          updateView !== undefined ||
          !snapshotsEqual(this.#snapshot, nextSnapshot)
        ) {
          throw new TypeError(
            "Wasm disabled result violated its correlation contract",
          );
        }
        outcome = Object.freeze({
          status,
          actionId: disabledActionId,
          reasonCode: disabledReasonCode,
          activation,
          snapshot: nextSnapshot,
        });
      } else if (status === "unchanged") {
        if (
          expectedKind === "action" ||
          eventKind !== undefined ||
          disabledActionId !== undefined ||
          disabledReasonCode !== undefined ||
          activation !== undefined ||
          updateView !== undefined ||
          !snapshotsEqual(this.#snapshot, nextSnapshot)
        ) {
          throw new TypeError(
            "Wasm unchanged result violated its correlation contract",
          );
        }
        outcome = Object.freeze({ status, snapshot: nextSnapshot });
      } else {
        throw new TypeError("Wasm command status is invalid");
      }

      const successorCleanup = transferGeneratedHandle(owned, successor);
      if (successorCleanup === undefined) {
        throw new TypeError(
          "Wasm successor observation ownership is unavailable",
        );
      }
      let cleanup = releaseGeneratedHandles(owned);
      const previousCleanup = this.#observationCleanup;
      const previousRelease =
        previousCleanup === undefined
          ? generatedCleanupFailure(
              new TypeError("current observation ownership is unavailable"),
            )
          : runGeneratedHandleCleanup(previousCleanup);
      if (cleanup.ok && !previousRelease.ok) {
        cleanup = previousRelease;
      }
      this.#observation = successor;
      this.#observationCleanup = successorCleanup;
      this.#snapshot = nextSnapshot;
      this.#projection = transition.projection;
      this.#rendered = transition.rendered;
      successor = undefined;
      if (historyGroupClosedBefore) {
        this.#publishCoreCommit("closeHistoryGroup", boundarySnapshot);
      }
      if (outcome.status === "committed") {
        this.#publishCoreCommit(outcome.eventKind, outcome.snapshot);
      }
      if (!cleanup.ok) {
        this.#state = "faulted";
        throw cleanup.error;
      }
      if (transition.domFailure) {
        this.#state = "reconcile";
        throw new DomReconciliationRequired();
      }
      return Object.freeze({ outcome, historyGroupClosedBefore });
    } finally {
      const cleanup = releaseGeneratedHandles(owned);
      if (!cleanup.ok && this.#state === "executing") {
        this.#state = "faulted";
        throw cleanup.error;
      }
    }
  }

  #consumeIntentResult(
    result: WasmIntentResultView,
    declaration: BrowserProfileIntentDescriptor,
    historyBoundaryRequested: boolean,
    containTypedRejection: boolean,
  ): ConsumedCommandOutcome {
    const previous = this.#requireObservation();
    const boundarySnapshot = this.#snapshot;
    if (
      (result as unknown) === previous ||
      (result as unknown) === this.#engineOwner ||
      (result as unknown) === this.#profileGeneration
    ) {
      throw new TypeError("Wasm intent result handle is invalid or aliased");
    }
    const owned = createGeneratedHandleRegistry();
    const resultClaimed = claimGeneratedHandle(owned, result, [
      previous,
      this.#engineOwner,
      this.#profileGeneration,
    ]);
    const resultAsynchronous = containGeneratedThenable(result);
    if (
      !resultClaimed ||
      resultAsynchronous ||
      !isIntentResultView(result) ||
      !wasmViewMatchesProfileGeneration(result, this.#profileGeneration)
    ) {
      const cleanup = releaseGeneratedHandles(owned);
      if (!cleanup.ok) throw cleanup.error;
      throw new TypeError(
        resultAsynchronous
          ? "Wasm intent result handle is asynchronous"
          : "Wasm intent result handle is invalid or aliased",
      );
    }

    const protectedHandles = [
      previous,
      this.#engineOwner,
      this.#profileGeneration,
    ] as const;
    let errorView: WasmCommandErrorView | undefined;
    let copiedError: WasmCommandError | null | undefined;
    let successor: WasmCommandObservationView | undefined;
    let nextSnapshot: WasmCommandSnapshot | null | undefined;
    let updateView: SemanticProjectionUpdateView | undefined;
    try {
      const status = result.status;
      const historyGroupClosedBefore = result.historyGroupClosedBefore;
      const intentId = result.intentId;
      const bindingId = result.bindingId;
      const actionId = result.actionId;
      const bindingPriority = result.bindingPriority;
      const blockedReasonCode = result.blockedReasonCode;
      const blockedActivation = result.blockedActivation;
      const blockedValueStatus = result.blockedValueStatus;
      const blockedValueContractName = result.blockedValueContractName;
      const blockedValueContractVersion = result.blockedValueContractVersion;
      const fallthroughCount = result.fallthroughCount;
      if (!generatedScalarsAreSynchronous([
        status,
        historyGroupClosedBefore,
        intentId,
        bindingId,
        actionId,
        bindingPriority,
        blockedReasonCode,
        blockedActivation,
        blockedValueStatus,
        blockedValueContractName,
        blockedValueContractVersion,
        fallthroughCount,
      ])) {
        throw new TypeError("Wasm intent result scalars are asynchronous");
      }
      if (
        typeof historyGroupClosedBefore !== "boolean" ||
        (historyGroupClosedBefore && !historyBoundaryRequested)
      ) {
        throw new TypeError("Wasm intent history-boundary result is invalid");
      }
      const fallthroughs = readIntentFallthroughs(result, fallthroughCount);

      errorView = result.error;
      if (errorView !== undefined) {
        claimSynchronousGeneratedHandle(owned, errorView, protectedHandles);
        copiedError = readError(errorView);
      }
      successor = result.observation();
      if (successor !== undefined) {
        claimSynchronousGeneratedHandle(owned, successor, protectedHandles);
        nextSnapshot = wasmViewMatchesProfileGeneration(
          successor,
          this.#profileGeneration,
        )
          ? readObservationSnapshot(successor)
          : null;
      }
      updateView = result.projectionUpdate();
      if (updateView !== undefined) {
        claimSynchronousGeneratedHandle(owned, updateView, protectedHandles);
        if (!wasmViewMatchesProfileGeneration(updateView, this.#profileGeneration)) {
          throw new TypeError(
            "Wasm intent projection update has the wrong profile generation",
          );
        }
      }

      if (status === "error") {
        if (
          historyGroupClosedBefore ||
          intentId !== undefined ||
          bindingId !== undefined ||
          actionId !== undefined ||
          bindingPriority !== undefined ||
          blockedReasonCode !== undefined ||
          blockedActivation !== undefined ||
          blockedValueStatus !== undefined ||
          blockedValueContractName !== undefined ||
          blockedValueContractVersion !== undefined ||
          fallthroughs === null ||
          fallthroughs.length !== 0 ||
          successor !== undefined ||
          updateView !== undefined ||
          errorView === undefined
        ) {
          throw new TypeError("Wasm intent error result violated its exact shape");
        }
        if (copiedError === null || copiedError === undefined) {
          throw new TypeError("Wasm intent error is invalid");
        }
        const cleanup = releaseGeneratedHandles(owned);
        if (!cleanup.ok) throw cleanup.error;
        if (copiedError.stale) this.#state = "faulted";
        if (containTypedRejection) {
          if (typedPreflightErrorIsDeterministicRejection(copiedError)) {
            return Object.freeze({
              outcome: Object.freeze({
                status: "rejected",
                error: copiedError,
                snapshot: this.#snapshot,
              }),
              historyGroupClosedBefore: false,
            });
          }
          this.#state = "faulted";
          throw new TypeError(
            "Wasm typed intent contradicted its compiled input contract",
          );
        }
        throw new KnownCommandRejection(copiedError);
      }

      if (
        errorView !== undefined ||
        successor === undefined ||
        nextSnapshot === undefined ||
        nextSnapshot === null ||
        intentId !== declaration.id ||
        fallthroughs === null
      ) {
        throw new TypeError("Wasm intent result violated its exact shape");
      }

      let transition: AppliedTransition = Object.freeze({
        projection: this.#projection,
        rendered: this.#rendered,
        metadata: undefined,
        domFailure: false,
      });
      let outcome: WasmCommandOutcome;
      if (status === "committed") {
        const selected = readSelectedIntentRoute(
          bindingId,
          actionId,
          bindingPriority,
          fallthroughs,
        );
        if (
          selected === null ||
          blockedReasonCode !== undefined ||
          blockedActivation !== undefined ||
          blockedValueStatus !== undefined ||
          blockedValueContractName !== undefined ||
          blockedValueContractVersion !== undefined ||
          updateView === undefined ||
          !committedSuccessorIsExact(this.#snapshot, nextSnapshot, "intent")
        ) {
          throw new TypeError(
            "Wasm committed intent violated its correlation contract",
          );
        }
        const ownedUpdate = updateView;
        const updateCleanup = transferGeneratedHandle(owned, ownedUpdate);
        if (updateCleanup === undefined) {
          throw new TypeError(
            "Wasm intent projection update ownership is unavailable",
          );
        }
        updateView = undefined;
        transition = this.#consumeAndRenderUpdate(
          ownedUpdate,
          updateCleanup,
          successor,
          nextSnapshot,
          [
            previous,
            result,
            successor,
            this.#engineOwner,
            this.#profileGeneration,
          ],
        );
        outcome = Object.freeze({
          status,
          eventKind: "intent",
          intentId,
          bindingId: selected.bindingId,
          actionId: selected.actionId,
          bindingPriority: selected.bindingPriority,
          fallthroughs,
          snapshot: nextSnapshot,
          render: transition.metadata,
        });
      } else if (status === "blocked") {
        const selected = readSelectedIntentRoute(
          bindingId,
          actionId,
          bindingPriority,
          fallthroughs,
        );
        const blockedValue = readBlockedIntentValue(
          declaration,
          blockedValueStatus,
          blockedValueContractName,
          blockedValueContractVersion,
        );
        if (
          selected === null ||
          !isQualifiedNameValue(blockedReasonCode) ||
          !intentActivationMatchesContract(
            blockedActivation,
            declaration.state.activation,
          ) ||
          blockedValue === null ||
          updateView !== undefined ||
          !snapshotsEqual(this.#snapshot, nextSnapshot)
        ) {
          throw new TypeError(
            "Wasm blocked intent violated its correlation contract",
          );
        }
        outcome = Object.freeze({
          status,
          intentId,
          bindingId: selected.bindingId,
          actionId: selected.actionId,
          bindingPriority: selected.bindingPriority,
          reasonCode: blockedReasonCode,
          activation: blockedActivation,
          blockedValueStatus: blockedValue.status,
          blockedValueContract: blockedValue.contract,
          fallthroughs,
          snapshot: nextSnapshot,
        });
      } else if (status === "unhandled") {
        if (
          bindingId !== undefined ||
          actionId !== undefined ||
          bindingPriority !== undefined ||
          blockedReasonCode !== undefined ||
          blockedActivation !== undefined ||
          blockedValueStatus !== undefined ||
          blockedValueContractName !== undefined ||
          blockedValueContractVersion !== undefined ||
          updateView !== undefined ||
          !snapshotsEqual(this.#snapshot, nextSnapshot)
        ) {
          throw new TypeError(
            "Wasm unhandled intent violated its correlation contract",
          );
        }
        outcome = Object.freeze({
          status,
          intentId,
          fallthroughs,
          snapshot: nextSnapshot,
        });
      } else {
        throw new TypeError("Wasm intent status is invalid");
      }

      const successorCleanup = transferGeneratedHandle(owned, successor);
      if (successorCleanup === undefined) {
        throw new TypeError(
          "Wasm intent successor observation ownership is unavailable",
        );
      }
      let cleanup = releaseGeneratedHandles(owned);
      const previousCleanup = this.#observationCleanup;
      const previousRelease = previousCleanup === undefined
        ? generatedCleanupFailure(
            new TypeError("current observation ownership is unavailable"),
          )
        : runGeneratedHandleCleanup(previousCleanup);
      if (cleanup.ok && !previousRelease.ok) cleanup = previousRelease;
      this.#observation = successor;
      this.#observationCleanup = successorCleanup;
      this.#snapshot = nextSnapshot;
      this.#projection = transition.projection;
      this.#rendered = transition.rendered;
      successor = undefined;
      if (historyGroupClosedBefore) {
        this.#publishCoreCommit("closeHistoryGroup", boundarySnapshot);
      }
      if (outcome.status === "committed") {
        this.#publishCoreCommit("intent", outcome.snapshot);
      }
      if (!cleanup.ok) {
        this.#state = "faulted";
        throw cleanup.error;
      }
      if (transition.domFailure) {
        this.#state = "reconcile";
        throw new DomReconciliationRequired();
      }
      return Object.freeze({ outcome, historyGroupClosedBefore });
    } finally {
      const cleanup = releaseGeneratedHandles(owned);
      if (!cleanup.ok && this.#state === "executing") {
        this.#state = "faulted";
        throw cleanup.error;
      }
    }
  }

  #consumeAndRenderUpdate(
    updateView: SemanticProjectionUpdateView,
    updateCleanup: GeneratedHandleCleanup,
    successor: WasmCommandObservationView,
    nextSnapshot: WasmCommandSnapshot,
    protectedHandles: readonly unknown[],
  ): AppliedTransition {
    // Track whether the rejected update's handle was released normally. A
    // failed release is an ownership fault, never a repairable misread.
    let updateReleased = false;
    const trackedCleanup = (): unknown => {
      const returned = Reflect.apply(updateCleanup, undefined, []) as unknown;
      updateReleased = returned === undefined;
      return returned;
    };
    const converted = (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(this.#projection))
      ? consumeNestedListSemanticProjectionUpdateWithCleanup(this.#projection, updateView, trackedCleanup,
          this.#profileGeneration, this.#profileDescriptor, protectedHandles)
      : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(this.#projection))
      ? consumeFlatListSemanticProjectionUpdateWithCleanup(this.#projection, updateView, trackedCleanup,
          this.#profileGeneration, this.#profileDescriptor, protectedHandles)
      : consumeSemanticProjectionUpdateWithCleanup(
      requireBaseCommandProjection(this.#projection),
      updateView,
      trackedCleanup,
      this.#profileGeneration,
      this.#projectionProfile,
      protectedHandles,
    );
    if (!converted.ok) {
      if (!updateReleased) {
        throw new TypeError("Wasm projection update is invalid");
      }
      return this.#repairRejectedUpdate(
        successor,
        nextSnapshot,
        [...protectedHandles, updateView],
      );
    }
    const update = converted.value;
    if (
      update.result.snapshot.lineage !== nextSnapshot.lineage ||
      update.result.snapshot.revision !== nextSnapshot.revision
    ) {
      throw new TypeError(
        "projection update and successor observation disagree",
      );
    }
    let rendered: ReturnType<BreditorDomRenderer["update"] | BreditorDomRenderer["updateFlatList"] | BreditorDomRenderer["updateNestedList"]>;
    try {
      if (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjectionUpdate(update)) {
        if (!(EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRenderedProjection(this.#rendered))) throw new TypeError("nested update requires nested render");
        rendered = this.#renderer.updateNestedList(this.#rendered, update);
      } else if (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjectionUpdate(update)) {
        if (!(EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRenderedProjection(this.#rendered))) throw new TypeError("list update requires list render");
        rendered = this.#renderer.updateFlatList(this.#rendered, update);
      } else {
        if (!isOwnedRenderedProjection(this.#rendered) || !isOwnedProjectionUpdate(update)) {
          throw new TypeError("base update requires base render");
        }
        rendered = this.#renderer.update(this.#rendered, update);
      }
    } catch {
      return Object.freeze({
        projection: update.result,
        rendered: this.#rendered,
        metadata: undefined,
        domFailure: true,
      });
    }
    if (!rendered.ok) {
      return Object.freeze({
        projection: update.result,
        rendered: this.#rendered,
        metadata: undefined,
        domFailure: true,
      });
    }
    let selectionWritten: boolean;
    try {
      selectionWritten = this.#readAndWriteCurrentSelection(
        successor,
        rendered.value.rendered,
        [...protectedHandles, updateView],
      );
    } catch (error) {
      // The update already installed this handle, but a malformed semantic
      // selection result makes the adapter permanently faulted. Release the
      // otherwise unreachable renderer authority before propagating.
      this.#releaseRender(rendered.value.rendered);
      throw error;
    }
    const snapshot: AppliedTransition = {
      projection: update.result,
      rendered: rendered.value.rendered,
      metadata: renderMetadata(rendered.value),
      domFailure: !selectionWritten,
    };
    return Object.freeze(snapshot);
  }

  /**
   * Replaces one rejected incremental update with a full projection re-read.
   *
   * The Rust core produced the rejected update deterministically, and the
   * same core state is still current at `successor`. One independent read of
   * the complete projection runs through the startup validators. If it
   * validates at exactly the successor snapshot, it is fully rendered and the
   * editor continues; otherwise the original rejection faults the adapter.
   * There is exactly one attempt per update, and a core error is never
   * repaired. See docs/WEBKIT_FAULT_RECOVERY.md.
   */
  #repairRejectedUpdate(
    successor: WasmCommandObservationView,
    nextSnapshot: WasmCommandSnapshot,
    protectedHandles: readonly unknown[],
  ): AppliedTransition {
    const read = this.#engine.projection;
    if (read === undefined || !wasmProfileGenerationIsLive(this.#profileGeneration)) {
      throw new TypeError("Wasm projection update is invalid");
    }
    const mode = this.#durableContract.mode;
    const repaired = readWasmRepairProjection(
      read,
      this.#engineOwner,
      this.#profileGeneration,
      successor,
      nextSnapshot,
      this.#projectionProfile,
      EXPERIMENTAL_BLOCK_PROFILES && mode === "v7" ? "nestedLists"
        : EXPERIMENTAL_BLOCK_PROFILES && mode === "v6" ? "flatLists"
        : mode === "v5" ? "textBlocks" : "base",
      protectedHandles,
    );
    if (
      !repaired.ok ||
      repaired.projection.snapshot.lineage !== nextSnapshot.lineage ||
      repaired.projection.snapshot.revision !== nextSnapshot.revision ||
      !repairedProjectionMatchesFamily(this.#projection, repaired.projection)
    ) {
      throw new TypeError("Wasm projection update is invalid");
    }
    const projection = repaired.projection;
    this.#repairedProjectionUpdates += 1;
    let rendered: ReturnType<BreditorDomRenderer["render"] | BreditorDomRenderer["renderFlatList"] | BreditorDomRenderer["renderNestedList"]>;
    try {
      rendered = (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(projection))
        ? this.#renderer.renderNestedList(this.#host, projection)
        : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(projection))
        ? this.#renderer.renderFlatList(this.#host, projection)
        : this.#renderer.render(this.#host, requireBaseCommandProjection(projection));
    } catch {
      return Object.freeze({
        projection,
        rendered: this.#rendered,
        metadata: undefined,
        domFailure: true,
      });
    }
    if (!rendered.ok) {
      return Object.freeze({
        projection,
        rendered: this.#rendered,
        metadata: undefined,
        domFailure: true,
      });
    }
    let selectionWritten: boolean;
    try {
      selectionWritten = this.#readAndWriteCurrentSelection(
        successor,
        rendered.value.rendered,
        protectedHandles,
      );
    } catch (error) {
      this.#releaseRender(rendered.value.rendered);
      throw error;
    }
    return Object.freeze({
      projection,
      rendered: rendered.value.rendered,
      metadata: renderMetadata(rendered.value),
      domFailure: !selectionWritten,
    });
  }

  #readAndWriteCurrentSelection(
    observation: WasmCommandObservationView,
    rendered: CommandRender,
    protectedHandles: readonly unknown[] = [],
  ): boolean {
    const selection = this.#readCurrentSelection(
      observation,
      rendered.projection,
      protectedHandles,
    );
    try {
      return this.#writeSelection(rendered, selection);
    } catch {
      return false;
    }
  }

  #readCurrentSelection(
    observation: WasmCommandObservationView,
    projection: CommandProjection,
    protectedHandles: readonly unknown[] = [],
  ): CommandSelection {
    const first = this.#readCurrentSelectionOnce(observation, projection, protectedHandles);
    if (first.ok) return first.value;
    // The core produced this selection deterministically from the current
    // state. One independent re-read must validate before the adapter faults;
    // core errors and shape violations above still throw without a re-read.
    const second = this.#readCurrentSelectionOnce(observation, projection, protectedHandles);
    if (!second.ok) throw new TypeError("Wasm semantic selection is invalid");
    this.#repairedSelections += 1;
    return second.value;
  }

  #readCurrentSelectionOnce(
    observation: WasmCommandObservationView,
    projection: CommandProjection,
    protectedHandles: readonly unknown[],
  ): Readonly<{ ok: true; value: CommandSelection }> | Readonly<{ ok: false }> {
    const owned = createGeneratedHandleRegistry();
    const allProtectedHandles = [
      observation,
      this.#engineOwner,
      this.#profileGeneration,
      ...protectedHandles,
    ] as const;
    let result: WasmSelectionResultView | undefined;
    let errorView: WasmCommandErrorView | undefined;
    let selectionView: SemanticSelectionView | undefined;
    try {
      result = this.#engine.selection(observation);
      if (allProtectedHandles.some((handle) => result === handle)) {
        throw new TypeError(
          "Wasm selection result handle is invalid or aliased",
        );
      }
      const resultClaimed = claimGeneratedHandle(
        owned,
        result,
        allProtectedHandles,
      );
      const resultAsynchronous = containGeneratedThenable(result);
      if (
        !resultClaimed ||
        resultAsynchronous ||
        !isSelectionResultView(result) ||
        !wasmViewMatchesProfileGeneration(result, this.#profileGeneration)
      ) {
        throw new TypeError(
          resultAsynchronous
            ? "Wasm selection result handle is asynchronous"
            : "Wasm selection result handle is invalid or aliased",
        );
      }
      const status = result.status;
      errorView = result.error;
      if (errorView !== undefined) {
        claimSynchronousGeneratedHandle(owned, errorView, allProtectedHandles);
      }
      selectionView = result.takeSelection();
      if (selectionView !== undefined) {
        claimSynchronousGeneratedHandle(
          owned,
          selectionView,
          allProtectedHandles,
        );
        if (!wasmViewMatchesProfileGeneration(
          selectionView,
          this.#profileGeneration,
        )) {
          throw new TypeError("Wasm semantic selection has the wrong profile generation");
        }
      }
      if (
        status !== "selection" ||
        errorView !== undefined ||
        selectionView === undefined
      ) {
        throw new TypeError("Wasm selection read violated its exact shape");
      }
      const ownedSelection = selectionView;
      const selectionCleanup = transferGeneratedHandle(owned, ownedSelection);
      if (selectionCleanup === undefined) {
        throw new TypeError("Wasm semantic selection ownership is unavailable");
      }
      selectionView = undefined;
      // Only a rejection whose handle was released normally may be re-read.
      let selectionReleased = false;
      const trackedCleanup = (): unknown => {
        const returned = Reflect.apply(selectionCleanup, undefined, []) as unknown;
        selectionReleased = returned === undefined;
        return returned;
      };
      const consumed = (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(projection))
        ? consumeNestedListSemanticSelectionWithCleanup(projection, ownedSelection, trackedCleanup, this.#profileGeneration)
        : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(projection))
        ? consumeFlatListSemanticSelectionWithCleanup(projection, ownedSelection, trackedCleanup, this.#profileGeneration)
        : consumeSemanticSelectionWithCleanup(
        requireBaseCommandProjection(projection),
        ownedSelection,
        trackedCleanup,
        this.#profileGeneration,
      );
      const cleanup = releaseGeneratedHandles(owned);
      if (!cleanup.ok) throw cleanup.error;
      if (consumed.ok) return Object.freeze({ ok: true as const, value: consumed.value });
      if (!selectionReleased || !wasmProfileGenerationIsLive(this.#profileGeneration)) {
        throw new TypeError("Wasm semantic selection is invalid");
      }
      return SELECTION_REJECTED;
    } finally {
      const cleanup = releaseGeneratedHandles(owned);
      if (!cleanup.ok) throw cleanup.error;
    }
  }

  #installRequestedSelection(selection: CommandSelectionSync): void {
    if (selection.kind === "preserve") {
      throw new TypeError("preserved selection cannot be installed into DOM");
    }
    const value = selection.kind === "range" ? selection.selection : null;
    if (!this.#writeSelection(this.#rendered, value)) {
      this.#state = "reconcile";
      throw new DomReconciliationRequired();
    }
  }

  #publishCoreCommit(
    eventKind: WasmCoreCommit["eventKind"],
    snapshot: WasmCommandSnapshot,
  ): void {
    if (this.#coreCommitObservers.size === 0) return;
    const commit: WasmCoreCommit = Object.freeze({ eventKind, snapshot });
    const observers = Array.from(this.#coreCommitObservers.values());
    for (const observer of observers) {
      try {
        containObserverResult(Reflect.apply(observer, undefined, [commit]));
      } catch {
        // Commit publication is observational and cannot invalidate core state.
      }
    }
  }

  #requireObservation(): WasmCommandObservationView {
    if (
      this.#observation === undefined ||
      !wasmProfileGenerationIsLive(this.#profileGeneration) ||
      !wasmViewMatchesProfileGeneration(this.#engine, this.#profileGeneration) ||
      !wasmViewMatchesProfileGeneration(
        this.#observation,
        this.#profileGeneration,
      )
    ) {
      throw new TypeError("Wasm command adapter has no live observation");
    }
    return this.#observation;
  }

  #requireCompositionLease(token: unknown): ActiveCompositionLease {
    const lease = this.#compositionLease;
    if (lease === undefined || token !== lease.token) {
      throw new TypeError("composition lease token is stale or foreign");
    }
    return lease;
  }

  #discardCompositionDomLease(lease: ActiveCompositionLease): void {
    if (lease.domLease === undefined) {
      return;
    }
    try {
      this.#discardDomLease(lease.domLease);
    } catch {
      // Best-effort cleanup only; callers preserve their primary failure.
    }
  }

  #discardDomLease(lease: AnyDomCompositionLease): void {
    if (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested") this.#renderer.discardNestedListCompositionDomLease(lease as NestedListDomCompositionLease);
    else if (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) this.#renderer.discardFlatListCompositionDomLease(lease as FlatListDomCompositionLease);
    else this.#renderer.discardCompositionDomLease(lease as DomCompositionLease);
  }

  #issueCompositionToken(selection: NonNullable<CommandSelection>, epoch: bigint, session: bigint): AnyCompositionToken {
    if (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" && (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(this.#projection)) &&
      (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRenderedProjection(this.#rendered)) && (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRangeSelection(selection))) {
      return issueNestedListCompositionDeliveryToken(this.#projection, this.#rendered, selection, epoch, session, this.#authority);
    }
    if (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === true && (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(this.#projection)) &&
      (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRenderedProjection(this.#rendered)) && (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRangeSelection(selection))) {
      return issueFlatListCompositionDeliveryToken(this.#projection, this.#rendered, selection, epoch, session, this.#authority);
    }
    if (!(EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) && isOwnedProjection(this.#projection) && isOwnedRenderedProjection(this.#rendered) &&
      isOwnedBaseRangeSelection(selection)) {
      return issueCompositionDeliveryToken(this.#projection, this.#rendered, selection, epoch, session, this.#authority);
    }
    throw new TypeError("composition dependencies have mismatched modes");
  }

  #ownsCompositionDomLease(lease: AnyDomCompositionLease): boolean {
    try {
      return (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRenderedProjection(this.#rendered))
        ? this.#renderer.ownsNestedListCompositionDomLease(lease, this.#rendered)
        : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRenderedProjection(this.#rendered))
        ? this.#renderer.ownsFlatListCompositionDomLease(lease, this.#rendered)
        : isOwnedRenderedProjection(this.#rendered) && this.#renderer.ownsCompositionDomLease(lease, this.#rendered);
    } catch {
      return false;
    }
  }

  #requireState(expected: AdapterState): void {
    if (this.#state !== expected) {
      throw new TypeError(`Wasm command adapter is ${this.#state}`);
    }
  }

  #ownsRender(rendered: CommandRender): boolean {
    return EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" ? this.#renderer.ownsNestedList(rendered) : (EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) ? this.#renderer.ownsFlatList(rendered) : this.#renderer.owns(rendered);
  }

  #tokenMatchesCurrentRender(token: unknown): token is CommandToken {
    if (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRenderedProjection(this.#rendered)) {
      return EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === "nested" && nestedListEditorDeliveryTokenMatches(token, this.#rendered, this.#deliveryEpoch, this.#authority);
    }
    if (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRenderedProjection(this.#rendered)) {
      return EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists === true && flatListEditorDeliveryTokenMatches(token, this.#rendered, this.#deliveryEpoch, this.#authority);
    }
    return !(EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) && isOwnedRenderedProjection(this.#rendered) &&
      editorDeliveryTokenMatches(token, this.#rendered, this.#deliveryEpoch, this.#authority);
  }

  #releaseRender(rendered: CommandRender): boolean {
    return (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRenderedProjection(rendered))
      ? this.#renderer.releaseNestedList(rendered) : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRenderedProjection(rendered))
      ? this.#renderer.releaseFlatList(rendered) : isOwnedRenderedProjection(rendered) && this.#renderer.release(rendered);
  }

  #writeSelection(rendered: CommandRender, selection: CommandSelection): boolean {
    if (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRenderedProjection(rendered)) {
      return this.#selectionBridge instanceof BreditorNestedListDomSelectionBridge &&
        (selection === null || (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRangeSelection(selection))) &&
        this.#selectionBridge.write(rendered, selection).ok;
    }
    if (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRenderedProjection(rendered)) {
      return this.#selectionBridge instanceof BreditorFlatListDomSelectionBridge &&
        (selection === null || (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRangeSelection(selection))) &&
        this.#selectionBridge.write(rendered, selection).ok;
    }
    return isOwnedRenderedProjection(rendered) && this.#selectionBridge instanceof BreditorDomSelectionBridge &&
      (selection === null || isOwnedBaseRangeSelection(selection)) &&
      this.#selectionBridge.write(rendered, selection).ok;
  }

  /** Narrows the legacy normal-delivery token construction path. */
  #baseCompositionDependencies(): {projection: BaseDocumentProjection; rendered: RenderedProjection; bridge: BreditorDomSelectionBridge} {
    if ((EXPERIMENTAL_BLOCK_PROFILES && this.#flatLists) || !isOwnedProjection(this.#projection) || !isOwnedRenderedProjection(this.#rendered) ||
        !(this.#selectionBridge instanceof BreditorDomSelectionBridge)) {
      throw new TypeError("legacy dependencies cannot use flat-list mode");
    }
    return {projection: this.#projection, rendered: this.#rendered, bridge: this.#selectionBridge};
  }
}

// This class owns generated handles and private adapter authority. Do not let
// application code replace methods after construction.
Object.freeze(WasmCommandAdapterCore.prototype);

/** Existing paragraph/heading command adapter, with unchanged admission. */
export class BreditorWasmCommandAdapter extends WasmCommandAdapterCore<EditorCommandRequest> {
  constructor(engine: WasmCommandEngineView, observation: WasmCommandObservationView, options: BreditorWasmCommandAdapterOptions) {
    super(engine, observation, options, false);
  }
  override get selectionBridge(): BreditorDomSelectionBridge { return super.selectionBridge as BreditorDomSelectionBridge; }
  override get rendered(): RenderedProjection { return super.rendered as RenderedProjection; }
  override get commandExecutor(): (request: EditorCommandRequest) => WasmCommandSequenceOutcome {
    return super.commandExecutor as (request: EditorCommandRequest) => WasmCommandSequenceOutcome;
  }
  override deliveryToken(): EditorDeliveryToken { return super.deliveryToken() as EditorDeliveryToken; }
  override acceptsDeliveryToken(token: unknown): token is EditorDeliveryToken { return super.acceptsDeliveryToken(token); }
  override execute(request: EditorCommandRequest): WasmCommandSequenceOutcome { return super.execute(request) as WasmCommandSequenceOutcome; }

  override beginCompositionLease(delivery: EditorDeliveryToken, selection: BaseRangeSelection, sessionId: bigint): CompositionDeliveryToken {
    return super.beginCompositionLease(delivery, selection, sessionId) as CompositionDeliveryToken;
  }
  override refineCompositionLease(token: CompositionDeliveryToken, selection: BaseRangeSelection): CompositionDeliveryToken {
    return super.refineCompositionLease(token, selection) as CompositionDeliveryToken;
  }
  override openCompositionDomLease(token: CompositionDeliveryToken): boolean { return super.openCompositionDomLease(token); }
  override restoreCompositionLease(token: CompositionDeliveryToken): WasmCompositionLeaseRestoreOutcome {
    return super.restoreCompositionLease(token) as WasmCompositionLeaseRestoreOutcome;
  }
  override recoverCompositionLease(token: CompositionDeliveryToken): WasmCompositionLeaseRestoreOutcome {
    return super.recoverCompositionLease(token) as WasmCompositionLeaseRestoreOutcome;
  }
  override restoreCanonicalRender(): WasmRenderReconciliationOutcome { return super.restoreCanonicalRender() as WasmRenderReconciliationOutcome; }
}

/** Explicit list delivery through the shared ownership/publication state machine. @internal */
export class BreditorFlatListWasmCommandAdapter extends WasmCommandAdapterCore<FlatListEditorCommandRequest> {
  constructor(engine: WasmCommandEngineView, observation: WasmCommandObservationView, options: BreditorFlatListWasmCommandAdapterOptions) {
    super(engine, observation, options, true);
  }
  override get selectionBridge(): BreditorFlatListDomSelectionBridge { return super.selectionBridge as BreditorFlatListDomSelectionBridge; }
  override get rendered(): RenderedProjection<FlatListDocumentProjection> { return super.rendered as RenderedProjection<FlatListDocumentProjection>; }
  override get commandExecutor(): (request: FlatListEditorCommandRequest) => WasmCommandSequenceOutcome<FlatListDocumentProjection> {
    return super.commandExecutor as (request: FlatListEditorCommandRequest) => WasmCommandSequenceOutcome<FlatListDocumentProjection>;
  }
  override deliveryToken(): FlatListEditorDeliveryToken { return super.deliveryToken() as FlatListEditorDeliveryToken; }
  override acceptsDeliveryToken(token: unknown): token is FlatListEditorDeliveryToken { return super.acceptsDeliveryToken(token); }
  override execute(request: FlatListEditorCommandRequest): WasmCommandSequenceOutcome<FlatListDocumentProjection> {
    return super.execute(request) as WasmCommandSequenceOutcome<FlatListDocumentProjection>;
  }

  override beginCompositionLease(delivery: FlatListEditorDeliveryToken, selection: FlatListRangeSelection, sessionId: bigint): FlatListCompositionDeliveryToken {
    return super.beginCompositionLease(delivery, selection, sessionId) as FlatListCompositionDeliveryToken;
  }
  override refineCompositionLease(token: FlatListCompositionDeliveryToken, selection: FlatListRangeSelection): FlatListCompositionDeliveryToken {
    return super.refineCompositionLease(token, selection) as FlatListCompositionDeliveryToken;
  }
  override openCompositionDomLease(token: FlatListCompositionDeliveryToken): boolean { return super.openCompositionDomLease(token); }
  override restoreCompositionLease(token: FlatListCompositionDeliveryToken): WasmCompositionLeaseRestoreOutcome<FlatListDocumentProjection> {
    return super.restoreCompositionLease(token) as WasmCompositionLeaseRestoreOutcome<FlatListDocumentProjection>;
  }
  override recoverCompositionLease(token: FlatListCompositionDeliveryToken): WasmCompositionLeaseRestoreOutcome<FlatListDocumentProjection> {
    return super.recoverCompositionLease(token) as WasmCompositionLeaseRestoreOutcome<FlatListDocumentProjection>;
  }
  override restoreCanonicalRender(): WasmRenderReconciliationOutcome<FlatListDocumentProjection> {
    return super.restoreCanonicalRender() as WasmRenderReconciliationOutcome<FlatListDocumentProjection>;
  }
}
/** Explicit nested delivery through the shared ownership/publication state machine. @internal */
export class BreditorNestedListWasmCommandAdapter extends WasmCommandAdapterCore<NestedListEditorCommandRequest> {
  constructor(engine: WasmCommandEngineView, observation: WasmCommandObservationView, options: BreditorNestedListWasmCommandAdapterOptions) {
    super(engine, observation, options, "nested");
  }
  override get selectionBridge(): BreditorNestedListDomSelectionBridge { return super.selectionBridge as BreditorNestedListDomSelectionBridge; }
  override get rendered(): RenderedProjection<NestedListDocumentProjection> { return super.rendered as RenderedProjection<NestedListDocumentProjection>; }
  override get commandExecutor(): (request: NestedListEditorCommandRequest) => WasmCommandSequenceOutcome<NestedListDocumentProjection> {
    return super.commandExecutor as (request: NestedListEditorCommandRequest) => WasmCommandSequenceOutcome<NestedListDocumentProjection>;
  }
  override deliveryToken(): NestedListEditorDeliveryToken { return super.deliveryToken() as NestedListEditorDeliveryToken; }
  override acceptsDeliveryToken(token: unknown): token is NestedListEditorDeliveryToken { return super.acceptsDeliveryToken(token); }
  override execute(request: NestedListEditorCommandRequest): WasmCommandSequenceOutcome<NestedListDocumentProjection> {
    return super.execute(request) as WasmCommandSequenceOutcome<NestedListDocumentProjection>;
  }

  override beginCompositionLease(delivery: NestedListEditorDeliveryToken, selection: NestedListRangeSelection, sessionId: bigint): NestedListCompositionDeliveryToken {
    return super.beginCompositionLease(delivery, selection, sessionId) as NestedListCompositionDeliveryToken;
  }
  override refineCompositionLease(token: NestedListCompositionDeliveryToken, selection: NestedListRangeSelection): NestedListCompositionDeliveryToken {
    return super.refineCompositionLease(token, selection) as NestedListCompositionDeliveryToken;
  }
  override openCompositionDomLease(token: NestedListCompositionDeliveryToken): boolean { return super.openCompositionDomLease(token); }
  override restoreCompositionLease(token: NestedListCompositionDeliveryToken): WasmCompositionLeaseRestoreOutcome<NestedListDocumentProjection> {
    return super.restoreCompositionLease(token) as WasmCompositionLeaseRestoreOutcome<NestedListDocumentProjection>;
  }
  override recoverCompositionLease(token: NestedListCompositionDeliveryToken): WasmCompositionLeaseRestoreOutcome<NestedListDocumentProjection> {
    return super.recoverCompositionLease(token) as WasmCompositionLeaseRestoreOutcome<NestedListDocumentProjection>;
  }
  override restoreCanonicalRender(): WasmRenderReconciliationOutcome<NestedListDocumentProjection> {
    return super.restoreCanonicalRender() as WasmRenderReconciliationOutcome<NestedListDocumentProjection>;
  }
}
Object.freeze(BreditorNestedListWasmCommandAdapter.prototype);
Object.freeze(BreditorWasmCommandAdapter.prototype);
Object.freeze(BreditorFlatListWasmCommandAdapter.prototype);

function requireBaseCommandProjection(projection: CommandProjection): BaseDocumentProjection {
  if (!isOwnedProjection(projection)) throw new TypeError("Expected a base browser projection");
  return projection;
}

function commandProjectionMatchesGeneration(projection: CommandProjection, generation: WasmProfileGenerationView): boolean {
  return (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(projection)) ? nestedListProjectionMatchesProfileGeneration(projection, generation)
    : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(projection)) ? flatListProjectionMatchesProfileGeneration(projection, generation)
    : isOwnedProjection(projection) && projectionMatchesProfileGeneration(projection, generation);
}

/**
 * @deprecated Every admitted editor request is executable as of 0.0.55; use
 * {@link isEditorCommandRequest} for new dispatchers.
 */
export function isEngineCommandRequest(
  request: EditorCommandRequest,
): request is EngineCommandRequest {
  return canonicalEditorCommandRequest(request) !== null;
}

function prepareSelection(
  selection: CommandSelectionSync,
): PreparedSelection | null {
  if (selection.kind === "none") {
    return Object.freeze({ kind: "none" });
  }
  if (selection.kind === "preserve") {
    return Object.freeze({ kind: "preserve" });
  }
  const scalars = (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListRangeSelection(selection.selection))
    ? nestedListSemanticRangeSelectionScalars(selection.selection) : (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListRangeSelection(selection.selection))
    ? flatListSemanticRangeSelectionScalars(selection.selection) : isOwnedBaseRangeSelection(selection.selection) ? semanticRangeSelectionScalars(selection.selection) : null;
  return scalars?.ok
    ? Object.freeze({ kind: "range", scalars: scalars.value })
    : null;
}

function invokeSetRangeSelection(
  engine: WasmCommandEngineView,
  expected: WasmCommandObservationView,
  scalars: SemanticRangeSelectionScalars,
): WasmCommandResultView {
  return engine.setRangeSelection(
    expected,
    scalars.anchorPointKind,
    scalars.anchorNodeIndex,
    scalars.anchorOffset,
    scalars.anchorAffinity,
    scalars.focusPointKind,
    scalars.focusNodeIndex,
    scalars.focusOffset,
    scalars.focusAffinity,
  );
}

function invokeEngineCommand(
  engine: WasmCommandEngineView,
  expected: WasmCommandObservationView,
  command: EngineCommand,
  closeHistoryGroupBefore: boolean,
): WasmCommandResultView {
  if (command.kind === "selection") {
    throw new TypeError(
      "selection synchronization has no second engine command",
    );
  }
  if (command.kind === "history") {
    return command.operation === "undo"
      ? engine.undo(expected, closeHistoryGroupBefore)
      : engine.redo(expected, closeHistoryGroupBefore);
  }
  if (command.kind === "control") {
    return engine.closeHistoryGroup(expected);
  }
  if (command.kind === "intent") {
    throw new TypeError("semantic intents use the intent result boundary");
  }
  return command.input.kind === "none"
    ? engine.executeNoInputAction(
        expected,
        command.actionId,
        closeHistoryGroupBefore,
      )
    : command.input.kind === "string"
      ? engine.executeStringAction(
          expected,
          command.actionId,
          command.input.value,
          closeHistoryGroupBefore,
        )
      : engine.executeTypedActionJson(
          expected,
          command.actionId,
          command.input.value,
          closeHistoryGroupBefore,
        );
}

function historyBoundaryOutcome(
  closed: boolean,
  snapshot: WasmCommandSnapshot,
): WasmCommandOutcome {
  return closed
    ? Object.freeze({
        status: "committed",
        eventKind: "closeHistoryGroup",
        snapshot,
        render: undefined,
      })
    : Object.freeze({ status: "unchanged", snapshot });
}

function expectedEventKind(command: EngineCommand): ExpectedEventKind {
  if (command.kind === "action") return "action";
  if (command.kind === "history") return command.operation;
  if (command.kind === "control") return "closeHistoryGroup";
  throw new TypeError("command has no ordinary event-kind contract");
}

function declaredIntent(
  descriptor: BrowserCompiledProfileDescriptor,
  intentId: string,
): BrowserProfileIntentDescriptor | undefined {
  for (let index = 0; index < descriptor.intents.length; index += 1) {
    const declaration = descriptor.intents[index];
    if (declaration?.id === intentId) return declaration;
  }
  return undefined;
}

function snapshotAdapterOptions(
  value: unknown,
  flatLists: boolean | "nested",
): ResolvedWasmCommandAdapterOptions | null {
  const legacyKeys = [
    "profileGeneration",
    "profileDescriptor",
    "renderer",
    "rendered",
    "selectionBridge",
  ] as const;
  let durableMode: WasmDurableMode = "v1";
  let record = readExactDataRecord(value, [...legacyKeys, "durableMode"]);
  if (record === null) {
    record = readExactDataRecord(value, legacyKeys);
  } else if (
    record["durableMode"] === "v1" ||
    record["durableMode"] === "v2" ||
    record["durableMode"] === "v3" ||
    record["durableMode"] === "v5" ||
    (EXPERIMENTAL_BLOCK_PROFILES && flatLists === true && record["durableMode"] === "v6") ||
    (EXPERIMENTAL_BLOCK_PROFILES && flatLists === "nested" && record["durableMode"] === "v7")
  ) {
    durableMode = record["durableMode"];
  } else {
    return null;
  }
  if (
    record === null ||
    (EXPERIMENTAL_BLOCK_PROFILES && flatLists === true && (!EXPERIMENTAL_BLOCK_PROFILES || durableMode !== "v6")) ||
    (EXPERIMENTAL_BLOCK_PROFILES && flatLists === "nested" && (!EXPERIMENTAL_BLOCK_PROFILES || durableMode !== "v7")) ||
    !wasmProfileGenerationIsLive(record["profileGeneration"]) ||
    !isAdapterProfileDescriptor(record["profileDescriptor"]) ||
    !browserCompiledProfileDescriptorMatchesGeneration(
      record["profileDescriptor"],
      record["profileGeneration"],
    ) ||
    !(record["renderer"] instanceof BreditorDomRenderer) ||
    !(EXPERIMENTAL_BLOCK_PROFILES && flatLists === "nested" ? record["selectionBridge"] instanceof BreditorNestedListDomSelectionBridge : (EXPERIMENTAL_BLOCK_PROFILES && flatLists) ? record["selectionBridge"] instanceof BreditorFlatListDomSelectionBridge : record["selectionBridge"] instanceof BreditorDomSelectionBridge)
  ) {
    return null;
  }
  const durableContract = durableContractForProfile(
    durableMode,
    record["profileDescriptor"],
  );
  if (durableContract === null) return null;
  return Object.freeze({
    durableMode,
    durableContract,
    profileGeneration: record["profileGeneration"],
    profileDescriptor: record["profileDescriptor"],
    renderer: record["renderer"],
    rendered: record["rendered"] as CommandRender,
    selectionBridge: record["selectionBridge"] as CommandBridge,
  });
}

const BASE_SCHEMA_FINGERPRINT =
  "sha256:68aecbceb27b88171cf2f64f4ff6af8f4372fb338467eafd5fbf89ab04401173";

function durableContractForProfile(
  mode: WasmDurableMode,
  descriptor: BrowserCompiledProfileDescriptor,
): WasmDurableJsonContract | null {
  if (mode === "v1") {
    return descriptor.schema.name === "breditor/base" &&
      descriptor.schema.version === 1 &&
      descriptor.schema.fingerprint === BASE_SCHEMA_FINGERPRINT &&
      descriptor.formats.length === 1 &&
      descriptor.formats[0]?.kind === "breditor/strong" &&
      descriptor.formats[0]?.revision === 1 &&
      descriptor.formats[0]?.properties.length === 0
      ? Object.freeze({ mode: "v1" })
      : null;
  }
  return Object.freeze({
    mode,
    schema: descriptor.schema,
    formats: descriptor.formats,
  });
}

function readObservationSnapshot(value: unknown): WasmCommandSnapshot | null {
  try {
    const observation = value as Partial<WasmCommandObservationView>;
    const lineage = observation.snapshotLineage;
    const revision = observation.snapshotRevision;
    if (
      !generatedScalarsAreSynchronous([lineage, revision]) ||
      typeof lineage !== "string" ||
      lineage.length === 0 ||
      lineage.length > 128 ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(lineage) ||
      typeof revision !== "string" ||
      !canonicalU64(revision)
    ) {
      return null;
    }
    return Object.freeze({ lineage, revision });
  } catch {
    return null;
  }
}

function isAdapterProfileDescriptor(
  value: unknown,
): value is BrowserCompiledProfileDescriptor {
  return isOwnedBrowserCompiledProfileDescriptor(value);
}

function readError(value: WasmCommandErrorView): WasmCommandError | null {
  try {
    const code = value.code;
    const message = value.message;
    if (
      !generatedScalarsAreSynchronous([code, message]) ||
      typeof code !== "string" ||
      !isStableCode(code) ||
      typeof message !== "string" ||
      message.length === 0 ||
      message.length > 256
    ) {
      return null;
    }
    const snapshot: WasmCommandError = {
      code,
      message,
      stale:
        code === "editor_engine.stale_engine" ||
        code === "editor_engine.stale_snapshot" ||
        code === "editor_engine.stale_history",
    };
    return Object.freeze(snapshot);
  } catch {
    return null;
  }
}

function snapshotEngineView(value: unknown): WasmCommandEngineView | null {
  try {
    if (!objectLike(value)) return null;
    // Read every method once, in the established order, before testing them.
    // Preserve each adapter call's exact arity and original receiver.
    const fields = [
      ["actionStates", 1], ["sessionCheckpointJson", 0], ["documentJson", 1],
      ["clearSelection", 1], ["setRangeSelection", 9], ["selection", 1],
      ["executeNoInputAction", 3], ["executeNoInputIntent", 3],
      ["executeStringAction", 4], ["executeTypedActionJson", 4], ["executeTypedIntentJson", 4],
      ["undo", 2], ["redo", 2], ["closeHistoryGroup", 1], ["matchesProfileGeneration", 1],
    ] as const;
    const captured = fields.map(([name, arity]) => ({
      name, arity, method: Reflect.get(value, name, value) as unknown,
    }));
    if (captured.some(({ method }) =>
      typeof method !== "function" || containGeneratedThenable(method))) return null;
    // The optional full projection read is captured last; an engine without
    // it keeps the original fault-on-rejection behavior.
    const projection = Reflect.get(value, "projection", value) as unknown;
    const snapshot: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const { name, arity, method } of captured) {
      snapshot[name] = (...args: unknown[]) => {
        args.length = arity;
        return Reflect.apply(method as Function, value, args);
      };
    }
    if (typeof projection === "function" && !containGeneratedThenable(projection)) {
      snapshot["projection"] = (expected: unknown) =>
        Reflect.apply(projection, value, [expected]);
    }
    return Object.freeze(snapshot) as unknown as WasmCommandEngineView;
  } catch {
    return null;
  }
}

function isCommandResultView(value: unknown): value is WasmCommandResultView {
  try {
    const result = value as Partial<WasmCommandResultView>;
    return (
      typeof value === "object" &&
      value !== null &&
      typeof result.observation === "function" &&
      typeof result.projectionUpdate === "function"
    );
  } catch {
    return false;
  }
}

function isIntentResultView(value: unknown): value is WasmIntentResultView {
  try {
    const result = value as Partial<WasmIntentResultView>;
    const names = [
      "matchesProfileGeneration", "observation", "projectionUpdate", "blockedReasonDetailJson",
      "blockedValueJson", "commitJson", "fallthroughBindingId", "fallthroughActionId",
      "fallthroughPriority", "fallthroughReasonCode", "fallthroughReasonDetailJson",
    ] as const;
    const methods = names.map((name) => result[name]);
    return (
      typeof value === "object" &&
      value !== null &&
      generatedScalarsAreSynchronous(methods) &&
      names.every((name) => typeof result[name] === "function")
    );
  } catch {
    return false;
  }
}

function objectLike(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

const OBSERVER_PROMISE_RESOLVE = Promise.resolve.bind(Promise);
const OBSERVER_PROMISE_CATCH = Promise.prototype.catch;
const IGNORE_OBSERVER_SETTLEMENT = (): undefined => undefined;

function containObserverResult(value: unknown): void {
  if (!objectLike(value)) return;
  try {
    const contained = OBSERVER_PROMISE_RESOLVE(value);
    Reflect.apply(OBSERVER_PROMISE_CATCH, contained, [
      IGNORE_OBSERVER_SETTLEMENT,
    ]);
  } catch {
    // Hostile thenable inspection and settlement remain observational only.
  }
}

function containGeneratedThenable(value: unknown): boolean {
  if (!objectLike(value)) return false;
  let then: unknown;
  try {
    then = (value as { then?: unknown }).then;
  } catch {
    return true;
  }
  if (then === undefined) return false;
  containObserverResult(value);
  return true;
}

function generatedScalarsAreSynchronous(values: readonly unknown[]): boolean {
  for (let index = 0; index < values.length; index += 1) {
    if (containGeneratedThenable(values[index])) return false;
  }
  return true;
}

function isSelectionResultView(
  value: unknown,
): value is WasmSelectionResultView {
  try {
    const result = value as Partial<WasmSelectionResultView>;
    return (
      typeof value === "object" &&
      value !== null &&
      typeof result.takeSelection === "function"
    );
  } catch {
    return false;
  }
}

type GeneratedHandleCleanup = () => unknown;

interface GeneratedHandleRegistry {
  readonly cleanups: Map<object, GeneratedHandleCleanup>;
}

type GeneratedCleanupResult =
  Readonly<{ ok: true }> | Readonly<{ ok: false; error: unknown }>;

const GENERATED_CLEANUP_SUCCESS: GeneratedCleanupResult = Object.freeze({
  ok: true,
});

function generatedCleanupFailure(error: unknown): GeneratedCleanupResult {
  return Object.freeze({ ok: false, error });
}

function createGeneratedHandleRegistry(): GeneratedHandleRegistry {
  return { cleanups: new Map<object, GeneratedHandleCleanup>() };
}

function claimGeneratedHandle(
  registry: GeneratedHandleRegistry,
  value: unknown,
  protectedHandles: readonly unknown[] = [],
): value is object {
  if (
    !objectLike(value) ||
    protectedHandles.some((handle) => value === handle) ||
    registry.cleanups.has(value)
  ) {
    return false;
  }
  try {
    const free = (value as { free?: unknown }).free;
    if (typeof free !== "function") return false;
    const receiver = value;
    registry.cleanups.set(
      receiver,
      () => Reflect.apply(free, receiver, []) as unknown,
    );
    return true;
  } catch {
    return false;
  }
}

function claimSynchronousGeneratedHandle(
  registry: GeneratedHandleRegistry,
  value: unknown,
  protectedHandles: readonly unknown[] = [],
): void {
  if (!objectLike(value)) {
    throw new TypeError("generated handle is not an object");
  }
  if (
    protectedHandles.some((handle) => value === handle) ||
    registry.cleanups.has(value)
  ) {
    throw new TypeError("generated handles alias protected ownership");
  }
  if (!claimGeneratedHandle(registry, value, protectedHandles)) {
    throw new TypeError("generated handle has no stable free method");
  }
  if (containGeneratedThenable(value)) {
    throw new TypeError("generated handle is asynchronous");
  }
}

function transferGeneratedHandle(
  registry: GeneratedHandleRegistry,
  value: unknown,
): GeneratedHandleCleanup | undefined {
  if (!objectLike(value)) return undefined;
  const cleanup = registry.cleanups.get(value);
  if (cleanup !== undefined) registry.cleanups.delete(value);
  return cleanup;
}

function runGeneratedHandleCleanup(
  cleanup: GeneratedHandleCleanup,
): GeneratedCleanupResult {
  try {
    const returned = Reflect.apply(cleanup, undefined, []) as unknown;
    if (returned === undefined) return GENERATED_CLEANUP_SUCCESS;
    containObserverResult(returned);
    return generatedCleanupFailure(
      new TypeError("generated handle free returned a value"),
    );
  } catch (error) {
    return generatedCleanupFailure(error);
  }
}

function releaseGeneratedHandles(
  registry: GeneratedHandleRegistry,
): GeneratedCleanupResult {
  let firstFailure: GeneratedCleanupResult = GENERATED_CLEANUP_SUCCESS;
  for (const [handle, cleanup] of Array.from(registry.cleanups.entries())) {
    registry.cleanups.delete(handle);
    const released = runGeneratedHandleCleanup(cleanup);
    if (firstFailure.ok && !released.ok) firstFailure = released;
  }
  return firstFailure;
}

function committedSuccessorIsExact(
  current: WasmCommandSnapshot,
  next: WasmCommandSnapshot,
  expectedKind: ExpectedEventKind | "intent",
): boolean {
  if (expectedKind === "closeHistoryGroup") {
    return snapshotsEqual(current, next);
  }
  if (current.lineage !== next.lineage) {
    return false;
  }
  try {
    return BigInt(next.revision) === BigInt(current.revision) + 1n;
  } catch {
    return false;
  }
}

function snapshotsEqual(
  left: WasmCommandSnapshot,
  right: WasmCommandSnapshot,
): boolean {
  return left.lineage === right.lineage && left.revision === right.revision;
}

const SELECTION_REJECTED: Readonly<{ ok: false }> = Object.freeze({ ok: false });

/** A repaired projection must stay in the adapter's exact projection family. */
function repairedProjectionMatchesFamily(
  current: CommandProjection,
  repaired: CommandProjection,
): boolean {
  if (EXPERIMENTAL_BLOCK_PROFILES && isOwnedNestedListProjection(current)) {
    return isOwnedNestedListProjection(repaired) &&
      nestedListProjectionDescriptor(repaired) === nestedListProjectionDescriptor(current);
  }
  if (EXPERIMENTAL_BLOCK_PROFILES && isOwnedFlatListProjection(current)) {
    return isOwnedFlatListProjection(repaired) && !isOwnedNestedListProjection(repaired) &&
      flatListProjectionDescriptor(repaired) === flatListProjectionDescriptor(current);
  }
  return isOwnedProjection(repaired) &&
    projectionProfileDescriptor(repaired) === projectionProfileDescriptor(requireBaseCommandProjection(current));
}

function renderMetadata(
  outcome: ProjectionRenderOutcome<CommandProjection>,
): WasmCommandRenderMetadata {
  return outcome.fallbackReason === undefined
    ? Object.freeze({
        mode: outcome.mode,
        rendererGeneration: outcome.rendered.rendererGeneration,
      })
    : Object.freeze({
        mode: outcome.mode,
        rendererGeneration: outcome.rendered.rendererGeneration,
        fallbackReason: outcome.fallbackReason,
      });
}

function isActivation(
  value: unknown,
): value is "stateless" | "inactive" | "active" | "mixed" {
  return (
    value === "stateless" ||
    value === "inactive" ||
    value === "active" ||
    value === "mixed"
  );
}

const MAX_WASM_INTENT_FALLTHROUGHS = 256;

interface SelectedIntentRoute {
  readonly bindingId: string;
  readonly actionId: string;
  readonly bindingPriority: number;
}

function readIntentFallthroughs(
  result: WasmIntentResultView,
  count: unknown,
): readonly WasmIntentFallthrough[] | null {
  if (
    typeof count !== "number" ||
    !Number.isSafeInteger(count) ||
    count < 0 ||
    count > MAX_WASM_INTENT_FALLTHROUGHS
  ) {
    return null;
  }
  try {
    const bindingIdAt = result.fallthroughBindingId;
    const actionIdAt = result.fallthroughActionId;
    const priorityAt = result.fallthroughPriority;
    const reasonCodeAt = result.fallthroughReasonCode;
    if (
      typeof bindingIdAt !== "function" ||
      typeof actionIdAt !== "function" ||
      typeof priorityAt !== "function" ||
      typeof reasonCodeAt !== "function"
    ) {
      return null;
    }
    const fallthroughs: WasmIntentFallthrough[] = [];
    const bindingIds = new Set<string>();
    const actionIds = new Set<string>();
    let priorPriority: number | undefined;
    for (let index = 0; index < count; index += 1) {
      const bindingId = Reflect.apply(bindingIdAt, result, [index]) as unknown;
      const actionId = Reflect.apply(actionIdAt, result, [index]) as unknown;
      const priority = Reflect.apply(priorityAt, result, [index]) as unknown;
      const reasonCode = Reflect.apply(reasonCodeAt, result, [index]) as unknown;
      if (
        !generatedScalarsAreSynchronous([
          bindingId,
          actionId,
          priority,
          reasonCode,
        ]) ||
        !isQualifiedNameValue(bindingId) ||
        !isQualifiedNameValue(actionId) ||
        !isI32(priority) ||
        !isQualifiedNameValue(reasonCode) ||
        bindingIds.has(bindingId) ||
        actionIds.has(actionId) ||
        (priorPriority !== undefined && priority >= priorPriority)
      ) {
        return null;
      }
      bindingIds.add(bindingId);
      actionIds.add(actionId);
      priorPriority = priority;
      fallthroughs.push(Object.freeze({
        bindingId,
        actionId,
        priority,
        reasonCode,
      }));
    }
    const sentinelBindingId = Reflect.apply(bindingIdAt, result, [count]) as unknown;
    const sentinelActionId = Reflect.apply(actionIdAt, result, [count]) as unknown;
    const sentinelPriority = Reflect.apply(priorityAt, result, [count]) as unknown;
    const sentinelReasonCode = Reflect.apply(reasonCodeAt, result, [count]) as unknown;
    if (
      !generatedScalarsAreSynchronous([
        sentinelBindingId,
        sentinelActionId,
        sentinelPriority,
        sentinelReasonCode,
      ]) ||
      sentinelBindingId !== undefined ||
      sentinelActionId !== undefined ||
      sentinelPriority !== undefined ||
      sentinelReasonCode !== undefined
    ) {
      return null;
    }
    return Object.freeze(fallthroughs);
  } catch {
    return null;
  }
}

function readSelectedIntentRoute(
  bindingId: unknown,
  actionId: unknown,
  bindingPriority: unknown,
  fallthroughs: readonly WasmIntentFallthrough[],
): Readonly<SelectedIntentRoute> | null {
  if (
    !isQualifiedNameValue(bindingId) ||
    !isQualifiedNameValue(actionId) ||
    !isI32(bindingPriority) ||
    fallthroughs.length >= MAX_WASM_INTENT_FALLTHROUGHS ||
    fallthroughs.some(
      (item) => item.bindingId === bindingId || item.actionId === actionId,
    ) ||
    (fallthroughs.length > 0 &&
      (fallthroughs[fallthroughs.length - 1]?.priority ?? bindingPriority) <=
        bindingPriority)
  ) {
    return null;
  }
  return Object.freeze({ bindingId, actionId, bindingPriority });
}

function intentActivationMatchesContract(
  activation: unknown,
  contract: BrowserProfileIntentDescriptor["state"]["activation"],
): activation is BrowserActionStateActivation {
  return contract === "stateless"
    ? activation === "stateless"
    : activation === "inactive" || activation === "active" || activation === "mixed";
}

function readBlockedIntentValue(
  declaration: BrowserProfileIntentDescriptor,
  status: unknown,
  name: unknown,
  version: unknown,
): Readonly<{
  status: BrowserActionStateValueStatus;
  contract: WasmIntentBlockedValueContract | undefined;
}> | null {
  const declared = declaration.state.value;
  if (declared === undefined) {
    return status === "unsupported" && name === undefined && version === undefined
      ? Object.freeze({ status, contract: undefined })
      : null;
  }
  if (
    (status !== "unset" && status !== "uniform" && status !== "mixed") ||
    name !== declared.name ||
    version !== declared.version
  ) {
    return null;
  }
  return Object.freeze({
    status,
    contract: Object.freeze({ name: declared.name, version: declared.version }),
  });
}

function isQualifiedNameValue(value: unknown): value is string {
  return typeof value === "string" && isQualifiedName(value);
}

function isI32(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= -2_147_483_648 &&
    value <= 2_147_483_647
  );
}

function isQualifiedName(value: string): boolean {
  return (
    value.length <= 128 && /^[a-z][a-z0-9._-]*\/[a-z][a-z0-9._-]*$/u.test(value)
  );
}

const MAX_U64 = 18_446_744_073_709_551_615n;

function isNonzeroU64(value: unknown): value is bigint {
  return typeof value === "bigint" && value > 0n && value <= MAX_U64;
}

function hostIsConnected(host: HTMLElement): boolean {
  try {
    const facts = nativeHtmlHostFacts(host);
    return (
      facts?.isConnected === true &&
      nativeDocumentDefaultView(facts.ownerDocument) !== null
    );
  } catch {
    return false;
  }
}

function compositionRestoreFailure(
  reason: "renderFailed" | "selectionWriteFailed",
): WasmCompositionLeaseRestoreOutcome {
  return Object.freeze({ ok: false, reason });
}

function isStableCode(value: string): boolean {
  return (
    value.length <= 128 &&
    /^[a-z][a-z0-9._-]*(?:\/[a-z][a-z0-9._-]*)?$/u.test(value)
  );
}

function typedPreflightErrorIsDeterministicRejection(
  error: WasmCommandError,
): boolean {
  if (error.stale) return false;
  switch (error.code) {
    case "breditor_wasm.action_value_json_limit":
    case "breditor_wasm.invalid_action_value_json":
    case "breditor_wasm.typed_input_rejected":
      return true;
    default:
      return false;
  }
}

function canonicalU64(value: string): boolean {
  if (!/^(?:0|[1-9][0-9]{0,19})$/u.test(value)) {
    return false;
  }
  try {
    return BigInt(value) <= 18_446_744_073_709_551_615n;
  } catch {
    return false;
  }
}

function readExactDataRecord(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> | null {
  try {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return null;
    }
    const ownKeys = Reflect.ownKeys(value);
    if (
      ownKeys.length !== keys.length ||
      ownKeys.some((key) => typeof key !== "string" || !keys.includes(key))
    ) {
      return null;
    }
    const record: Record<string, unknown> = Object.create(null) as Record<
      string,
      unknown
    >;
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || !("value" in descriptor)) {
        return null;
      }
      record[key] = descriptor.value;
    }
    return record;
  } catch {
    return null;
  }
}

class KnownCommandRejection extends Error {
  readonly stale: boolean;

  constructor(error: WasmCommandError) {
    super(`${error.code}: ${error.message}`);
    this.name = "KnownCommandRejection";
    this.stale = error.stale;
  }
}

class DomReconciliationRequired extends Error {
  constructor() {
    super(
      "the semantic command published, but canonical DOM restoration is required",
    );
    this.name = "DomReconciliationRequired";
  }
}
