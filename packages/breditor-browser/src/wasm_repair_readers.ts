import type { WasmCommandObservationView } from "./wasm_command_adapter.js";
import type { BrowserCompiledProfileDescriptor, WasmProfileGenerationView } from "./wasm_profile_descriptor.js";
import type { BaseDocumentProjection } from "./projection.js";
import type { FlatListDocumentProjection } from "./flat_list_projection.js";
import type { NestedListDocumentProjection } from "./nested_list_projection.js";

/** Projection family a live adapter re-reads, selected by its durable mode. @internal */
export type WasmRepairProjectionMode = "base" | "textBlocks" | "flatLists" | "nestedLists";

/**
 * One validated full projection re-read, or undefined on any failure.
 * See docs/WEBKIT_FAULT_RECOVERY.md. @internal
 */
export type WasmRepairProjectionReader = (
  generation: WasmProfileGenerationView,
  observation: WasmCommandObservationView,
  expected: Readonly<{ lineage: string; revision: string }>,
  profile: string | BrowserCompiledProfileDescriptor,
  mode: WasmRepairProjectionMode,
  protectedHandles: readonly unknown[],
) => BaseDocumentProjection | FlatListDocumentProjection | NestedListDocumentProjection | undefined;

/**
 * Repair readers of engine owners minted by browser bootstrap. Command
 * adapters look up their engine here, so they never import the bootstrap
 * module. Not exported by the package. @internal
 */
export const WASM_REPAIR_READERS = new WeakMap<object, WasmRepairProjectionReader>();
