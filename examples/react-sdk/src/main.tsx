import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { LocalInitial } from "@breditor/editor";
import { BreditorEditor, type BreditorEditorHandle } from "@breditor/editor/react";

const storageKey = "breditor-react-sdk-example";

function initialDocument(): LocalInitial {
  const checkpoint = sessionStorage.getItem(storageKey);
  return checkpoint === null
    ? { kind: "empty", documentId: "react-sdk-example", blockId: "body" }
    : { kind: "checkpoint", checkpointJson: checkpoint };
}

function App() {
  const editor = useRef<BreditorEditorHandle>(null);
  const [initial, setInitial] = useState<LocalInitial | null>(null);
  const [ready, setReady] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [status, setStatus] = useState("Editor closed");

  function open() {
    try {
      setInitial(initialDocument());
      setStatus("Opening editor");
    } catch {
      setStatus("The saved checkpoint could not be read");
    }
  }

  function close() {
    setInitial(null);
    setReady(false);
    setStatus("Editor closed");
  }

  function save() {
    try {
      const checkpoint = editor.current?.checkpointJson();
      if (checkpoint == null) return;
      sessionStorage.setItem(storageKey, checkpoint);
      setStatus("Checkpoint saved");
    } catch {
      setStatus("The checkpoint could not be saved");
    }
  }

  return <>
    <h1>Breditor React SDK example</h1>
    <div className="session-controls">
      <button type="button" onClick={open} disabled={initial !== null}>Open editor</button>
      <button type="button" onClick={close} disabled={initial === null}>Close editor</button>
      <button type="button" onClick={save} disabled={!ready}>Save checkpoint</button>
      <label>
        <input type="checkbox" checked={readOnly} onChange={event => setReadOnly(event.currentTarget.checked)} />
        Read only
      </label>
      <span role="status">{status}</span>
    </div>
    {initial && <BreditorEditor
      ref={editor}
      initialOptions={{ initial, label: "Document" }}
      readOnly={readOnly}
      onReady={() => { setReady(true); setStatus("Editor ready"); }}
      onError={() => setStatus("The editor reported an error")}
    />}
  </>;
}

createRoot(document.getElementById("app")!).render(<StrictMode><App /></StrictMode>);
