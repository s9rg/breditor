import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { LocalInitial } from "@breditor/editor";
import { BreditorEditor, type BreditorEditorHandle } from "@breditor/editor/react";

const storageKey = "breditor-react-sdk-example";
const blankDocument: LocalInitial = { kind: "empty", documentId: "react-sdk-example", blockId: "body" };

function initialDocument(): LocalInitial {
  const checkpoint = sessionStorage.getItem(storageKey);
  return checkpoint === null
    ? blankDocument
    : { kind: "checkpoint", checkpointJson: checkpoint };
}

function App() {
  const editor = useRef<BreditorEditorHandle>(null);
  const [initial, setInitial] = useState<LocalInitial | null>(null);
  const [ready, setReady] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [canOpenBlank, setCanOpenBlank] = useState(false);
  const [status, setStatus] = useState("Editor closed");

  function start(document: LocalInitial) {
    setInitial(document);
    setCanOpenBlank(false);
    setStatus("Opening editor");
  }

  function open() {
    try {
      start(initialDocument());
    } catch {
      setCanOpenBlank(true);
      setStatus("The saved checkpoint could not be read");
    }
  }

  function close() {
    setInitial(null);
    setReady(false);
    setCanOpenBlank(false);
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
      {canOpenBlank && <button type="button" onClick={() => start(blankDocument)}>Open a blank editor</button>}
      <button type="button" onClick={close} disabled={initial === null}>Close editor</button>
      <button type="button" onClick={save} disabled={!ready}>Save checkpoint</button>
      <label>
        <input type="checkbox" checked={readOnly} onChange={event => setReadOnly(event.currentTarget.checked)} />
        Read only
      </label>
      <span role="status">{status}</span>
    </div>
    {initial && <BreditorEditor
      key={initial.kind}
      ref={editor}
      initialOptions={{ initial, label: "Document" }}
      readOnly={readOnly}
      onReady={() => { setReady(true); setCanOpenBlank(false); setStatus("Editor ready"); }}
      onError={() => {
        if (initial.kind === "checkpoint" && !editor.current?.getEditor()) {
          setCanOpenBlank(true);
          setStatus("The saved checkpoint could not be opened");
        } else {
          setStatus("The editor reported an error");
        }
      }}
    />}
  </>;
}

createRoot(document.getElementById("app")!).render(<StrictMode><App /></StrictMode>);
