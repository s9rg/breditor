import {
  openLocalDocumentEditor, RichAssetStore, RichDocumentSessionStore, standardSchemaFingerprintV4,
} from "@breditor/editor";
import { openSharedDocumentEditor } from "@breditor/editor/collaboration";
import { importDocx } from "@breditor/interchange/docx-import";

const host = document.querySelector("#editor");
const storeOptions = { richLanguage: 4, schemaFingerprint: standardSchemaFingerprintV4, history: "explicit" };
const state = { editor: undefined, core: undefined, assets: undefined, errors: [] };

function assert(condition, message) {
  if (!condition) throw Error(message);
}

async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function open(input, restore) {
  const { producer, owner } = input;
  const database = `docx-import-${producer}-${owner}`;
  state.owner = owner;
  state.database = database;
  state.errors = [];
  state.assets = await RichAssetStore.open(database + "-assets");
  const options = {
    host,
    richLanguage: 4,
    selectionEditing: "document-v1",
    rangeEditing: "general-v1",
    history: "explicit",
    resolveAsset: reference => state.assets.resolve(reference.asset),
    toolbar(core, standard) {
      state.core = core;
      return standard;
    },
    onError: error => state.errors.push(String(error)),
  };
  const initial = { kind: "empty", documentId: database, blockId: "body" };
  if (owner === "shared") {
    state.editor = await openSharedDocumentEditor({
      ...options,
      database,
      room: "docx-test",
      writer: "1024",
      initial: restore ? { kind: "resume" } : initial,
    });
    return;
  }
  if (!restore) {
    state.editor = await openLocalDocumentEditor({ ...options, initial });
    return;
  }
  const store = await RichDocumentSessionStore.open(database, storeOptions);
  try {
    const checkpointJson = await store.load();
    assert(typeof checkpointJson === "string", "The local saved checkpoint is missing");
    state.editor = await openLocalDocumentEditor({
      ...options,
      initial: { kind: "documentCheckpoint", checkpointJson },
    });
  } finally {
    store.close();
  }
}

function snapshot() {
  const { documentJson, undoDepth, redoDepth } = state.editor.view();
  return { documentJson, checkpoint: state.editor.checkpointJson(), undoDepth, redoDepth, errors: [...state.errors] };
}

async function close() {
  try {
    if (state.owner === "shared") await state.editor.close();
    else state.editor.dispose();
  } finally {
    state.assets.close();
  }
}

window.docxImportReview = {
  async paste(input) {
    await open(input, false);
    const before = snapshot();
    const response = await fetch(`/${input.producer}.docx`);
    assert(response.ok, "Unable to load the DOCX fixture");
    const bytes = await response.arrayBuffer();
    const images = [];
    const imported = await importDocx(state.core, bytes, {
      async image(image) {
        const asset = await state.assets.ingest(new Blob([image.bytes], { type: image.contentType }));
        images.push({ asset: asset.asset, sha256: await sha256(image.bytes) });
        return { asset: asset.asset, generation: "docx-import-v1" };
      },
    });
    assert(imported.ok, `DOCX admission failed: ${JSON.stringify(imported)}`);
    assert(snapshot().checkpoint === before.checkpoint, "DOCX admission changed the active checkpoint");
    state.editor.selectDocument();
    state.editor.pasteDocumentClipboard(imported.value.structuredJson);
    return {
      before,
      after: snapshot(),
      plainText: imported.value.plainText,
      documentSha256: await sha256(bytes),
      images,
      losses: imported.losses,
    };
  },
  snapshot,
  focus() {
    state.editor.focus();
  },
  async saveAndClose() {
    const saved = snapshot();
    if (state.owner === "shared") {
      await state.editor.flush();
    } else {
      const store = await RichDocumentSessionStore.open(state.database, storeOptions);
      try {
        await store.save(saved.checkpoint);
      } finally {
        store.close();
      }
    }
    await close();
    return saved;
  },
  async restore(input) {
    await open(input, true);
    return snapshot();
  },
  async assetHash(asset) {
    const blob = await state.assets.blob(asset);
    return blob ? sha256(await blob.arrayBuffer()) : null;
  },
  close,
};
