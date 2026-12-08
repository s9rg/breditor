import * as native from "@breditor/collaboration/wasm";
import {
  compileStandardSharedProfileV1, compileStandardStructuralSharedProfileV2,
  compileStandardLayoutSharedProfileV3, compileStandardRichSharedProfileV4,
  type SharedProfileDescriptor, type SharedProfileModule,
} from "@breditor/collaboration";
import {
  standardSharedProfileConfiguration, structuralSharedProfileConfigurationV2,
  layoutSharedProfileConfigurationV3, richSharedProfileConfigurationV4,
  SharedPresence, SharedPresenceRoster, type SharedEditorSession, type SharedDocumentEditorSession,
} from "@breditor/editor/collaboration";

const runtime: SharedProfileModule = native;
void compileStandardSharedProfileV1(runtime, standardSharedProfileConfiguration);
void compileStandardStructuralSharedProfileV2(runtime, structuralSharedProfileConfigurationV2);
void compileStandardLayoutSharedProfileV3(runtime, layoutSharedProfileConfigurationV3);
void compileStandardRichSharedProfileV4(runtime, richSharedProfileConfigurationV4);

// @ts-expect-error A configuration selected for V1 cannot use the V2 factory.
void compileStandardStructuralSharedProfileV2(runtime, standardSharedProfileConfiguration);
// @ts-expect-error A configuration selected for V3 cannot use the V4 factory.
void compileStandardRichSharedProfileV4(runtime, layoutSharedProfileConfigurationV3);
// @ts-expect-error This is a closed set of configuration versions.
void compileStandardRichSharedProfileV4(runtime, { ...richSharedProfileConfigurationV4, formatVersion: 5 });

function originalJournal(descriptor: SharedProfileDescriptor): 12 | 13 | 14 | 15 | 16 | 17 {
  if (descriptor.modelVersion === 12) {
    const journal: 13 = descriptor.journalVersion;
    const language: 2 = descriptor.richLanguageVersion;
    void language;
    return journal;
  }
  return descriptor.journalVersion;
}
void originalJournal;

function mountSessionRosters(original: SharedEditorSession, document: SharedDocumentEditorSession, host: HTMLElement) {
  const presence = new SharedPresence(original.core);
  const documentPresence = new SharedPresence(document.core, { selectionEditing: "document-v1" });
  const roster = new SharedPresenceRoster({ editor: original, presence, host });
  const documentRoster = new SharedPresenceRoster({ editor: document, presence: documentPresence, host, selectionEditing: "document-v1" });
  // @ts-expect-error A document-scope registry cannot read a rich selection session.
  void new SharedPresenceRoster({ editor: original, presence: documentPresence, host, selectionEditing: "document-v1" });
  roster.dispose();
  documentRoster.dispose();
  presence.dispose();
  documentPresence.dispose();
}
void mountSessionRosters;
