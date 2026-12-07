//! Whole-document replacement for original-family owners: original view/checkpoint reads never see
//! a document selection, and Undo restores the exact previous content and text selection.
#![cfg(feature = "experimental-rich-content")]
#[path = "../../breditor-core/tests/support/coverage_fixture.rs"]
mod fixture;
use breditor_wasm::{BreditorRichEditor, BreditorRichProfile, BreditorStringResult};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
fn read(mut r: BreditorStringResult) -> Result<String> {
    r.take_value().ok_or("native read".into())
}
fn view(a: &BreditorRichEditor) -> Result<Value> {
    Ok(serde_json::from_str(&read(a.observe().view_json())?)?)
}
fn setup() -> Result<(BreditorRichProfile, BreditorRichEditor)> {
    let p=BreditorRichProfile::from_standard_layout_bootstrap_json_v3(&json!({"format":"breditor/profile-bootstrap","formatVersion":8,"schema":{"name":"example/document-wasm","version":1},"extensions":[]}).to_string()).take_profile().ok_or("profile")?;
    let binding: Value = serde_json::from_str(&read(p.descriptor_json())?)?;
    let input=json!({"format":"breditor/document","formatVersion":2,"schema":binding["schema"],"schemaFingerprint":binding["schemaFingerprint"],"root":fixture::root()}).to_string();
    let a = p.create_editor(&input, "100").take_editor().ok_or("owner")?;
    Ok((p, a))
}
#[test]
fn original_owner_replaces_whole_document_with_exact_undo_and_original_checkpoints() -> Result {
    for natural in [false, true] {
        let (p, mut a) = setup()?;
        let (_, donor) = setup()?;
        assert_eq!(a.document_replace_version(), "1");
        // The whole-document read neither needs nor creates a document selection.
        let transfer: Value =
            serde_json::from_str(&read(donor.observe().whole_document_clipboard_json())?)?;
        assert_eq!(transfer["kind"], "flow");
        assert!(view(&donor)?["selection"].is_null());
        let clipboard = transfer["structuredJson"].as_str().ok_or("clipboard")?;
        if natural {
            read(a.enable_typing_history(&a.observe()))?;
        }
        let caret = json!({"block":"q1","offset":"1","affinity":"after"});
        let selection = json!({"kind":"text","anchor":caret,"focus":caret});
        assert_eq!(
            a.execute(
                &a.observe(),
                &json!({"kind":"setSelection","selection":selection}).to_string()
            )
            .status(),
            "selection"
        );
        let stale = a.observe();
        let source = read(a.observe().document_json())?;
        let before = read(a.checkpoint_json())?;
        for bad in [
            "bad".into(),
            json!({"clipboardJson":clipboard,"prefix":"fresh","extra":true}).to_string(),
            json!({"clipboardJson":"bad","prefix":"fresh"}).to_string(),
            json!({"clipboardJson":clipboard,"prefix":""}).to_string(),
        ] {
            assert_eq!(a.replace_document_clipboard(&a.observe(), &bad).status(), "error");
            assert_eq!(read(a.checkpoint_json())?, before);
        }
        let input = json!({"clipboardJson":clipboard,"prefix":"whole-replace"}).to_string();
        assert_eq!(a.replace_document_clipboard(&donor.observe(), &input).status(), "error");
        // The document-selection paste still requires its explicit scope.
        assert_eq!(a.paste_document_clipboard(&a.observe(), &input).status(), "error");
        assert_eq!(read(a.checkpoint_json())?, before);
        assert_eq!(a.replace_document_clipboard(&a.observe(), &input).status(), "content");
        assert_eq!(a.replace_document_clipboard(&stale, &input).status(), "error");
        let after = view(&a)?;
        assert_eq!(after["undoDepth"], 1);
        assert_eq!(after["selection"]["kind"], "text");
        assert_eq!(after["selection"]["anchor"], after["selection"]["focus"]);
        let pasted = read(a.observe().document_json())?;
        // Original checkpoint families save and restore every before/after state.
        let exact = read(a.checkpoint_json())?;
        let mut b =
            if natural { p.restore_typing_editor(&exact) } else { p.restore_editor(&exact) }
                .take_editor()
                .ok_or("rich restore")?;
        assert_eq!(read(b.checkpoint_json())?, exact);
        for command in ["undo", "redo", "undo", "redo"] {
            let kind = json!({"kind":command}).to_string();
            assert_eq!(a.execute(&a.observe(), &kind).status(), command);
            assert_eq!(b.execute(&b.observe(), &kind).status(), command);
            assert_eq!(read(a.checkpoint_json())?, read(b.checkpoint_json())?);
            if command == "undo" {
                assert_eq!(read(a.observe().document_json())?, source);
                assert_eq!(view(&a)?["selection"], selection);
            } else {
                assert_eq!(read(a.observe().document_json())?, pasted);
                assert_eq!(view(&a)?["selection"], after["selection"]);
            }
        }
        read(a.set_read_only(&a.observe(), true))?;
        let exact = read(a.checkpoint_json())?;
        let again = json!({"clipboardJson":clipboard,"prefix":"read-only"}).to_string();
        assert_eq!(a.replace_document_clipboard(&a.observe(), &again).status(), "error");
        assert_eq!(read(a.checkpoint_json())?, exact);
    }
    Ok(())
}
