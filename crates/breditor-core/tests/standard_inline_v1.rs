//! Native source-of-truth contracts for the optional standard inline preset.
#![cfg(feature = "experimental-rich-content")]
use breditor_core::{
    codec::{
        DocumentJsonCodecV2, RichFormatsJsonCodec, RichSessionJsonCodec,
        STANDARD_SCRIPT_STATE_FORMAT, STANDARD_SCRIPT_STATE_VERSION, encode_inline_format_catalog,
        encode_standard_script_state_v1,
    },
    extension::{
        ExtensionId, ExtensionLimits, ExtensionManifest, ExtensionSet, ExtensionVersion,
        InlineFormatSpecV1,
    },
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichDocument, RichInlineFormatState, RichLocalSession, RichSelectionFormatChange,
        RichSelectionKind, RichTextPoint, STANDARD_INLINE_EXTENSION_V1_NAME,
        StandardInlineFormatV1, StandardScriptStateV1, inspect_selection_format,
        inspect_standard_script_v1, standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, PersistedTypeRevision, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
fn name(value: &str) -> Result<QualifiedName> {
    Ok(QualifiedName::try_new(value)?)
}
fn schema(manifests: Vec<ExtensionManifest>) -> Result<CompiledSchema> {
    Ok(CompiledSchema::try_compile_rich_content_profile(
        SchemaId::new(name("example/standard-rich")?, SchemaVersion::try_new(1)?),
        &ExtensionSet::try_new(manifests, ExtensionLimits::default())?,
    )?)
}
fn context() -> Result<EditorContext> {
    Ok(EditorContext::new(schema(vec![standard_inline_extension_v1()])?, DocumentLimits::default()))
}
fn literal(kind: StandardInlineFormatV1, properties: Value) -> Value {
    let mut literal = json!({"type":kind.kind().as_str(),"properties":null});
    literal["properties"] = properties;
    literal
}

#[test]
fn preset_has_exact_twelve_identities_and_does_not_change_the_ordinary_profile() -> Result {
    let plain = schema(vec![])?;
    let standard = schema(vec![standard_inline_extension_v1()])?;
    let catalog: Value = serde_json::from_str(&encode_inline_format_catalog(&standard))?;
    let kinds: Vec<_> = catalog["formats"]
        .as_array()
        .ok_or("formats")?
        .iter()
        .map(|format| format["kind"].as_str().unwrap_or_default())
        .collect();
    assert_eq!(
        kinds,
        vec![
            "breditor-inline/background-color",
            "breditor-inline/code",
            "breditor-inline/font-family",
            "breditor-inline/italic",
            "breditor-inline/link",
            "breditor-inline/strike",
            "breditor-inline/subscript",
            "breditor-inline/superscript",
            "breditor-inline/text-color",
            "breditor-inline/text-size",
            "breditor-inline/underline",
            "breditor/strong"
        ]
    );
    assert!(
        catalog["formats"]
            .as_array()
            .ok_or("formats")?
            .iter()
            .all(|format| format["revision"] == 1)
    );
    let plain_catalog: Value = serde_json::from_str(&encode_inline_format_catalog(&plain))?;
    assert_eq!(plain_catalog["formats"].as_array().ok_or("plain")?.len(), 1);
    assert_ne!(plain.fingerprint(), standard.fingerprint());
    assert_eq!(standard.fingerprint(), schema(vec![standard_inline_extension_v1()])?.fingerprint());
    Ok(())
}

#[test]
fn preset_catalog_pins_complete_required_domains_and_contains_no_actions() -> Result {
    let context = context()?;
    let catalog: Value = serde_json::from_str(&encode_inline_format_catalog(context.schema()))?;
    let formats = catalog["formats"].as_array().ok_or("formats")?;
    let properties = |kind: &str| {
        formats.iter().find(|f| f["kind"] == kind).map_or(Value::Null, |f| f["properties"].clone())
    };
    assert_eq!(
        properties("breditor-inline/link"),
        json!([
            {"name":"breditor-inline/href","presence":"required","valueType":{"kind":"string","minimumUtf8Bytes":1,"maximumUtf8Bytes":2048}},
            {"name":"breditor-inline/new-window","presence":"required","valueType":{"kind":"boolean"}}
        ])
    );
    for (kind, property, minimum, maximum) in [
        ("text-color", "rgb24", 0, 0x00ff_ffff),
        ("background-color", "rgb24", 0, 0x00ff_ffff),
        ("text-size", "pixels", 8, 96),
        ("font-family", "family", 1, 4),
    ] {
        assert_eq!(
            properties(format!("breditor-inline/{kind}").as_str()),
            json!([{"name":format!("breditor-inline/{property}"),"presence":"required","valueType":{"kind":"integer","minimum":minimum,"maximum":maximum}}])
        );
    }
    let manifest = standard_inline_extension_v1();
    assert!(manifest.inline_format_toggles().is_empty());
    assert!(manifest.inline_format_sets().is_empty());
    assert_eq!(manifest.id().name().as_str(), STANDARD_INLINE_EXTENSION_V1_NAME);
    Ok(())
}

#[test]
fn compiled_preset_admits_only_exact_semantic_literals_at_every_numeric_boundary() -> Result {
    use StandardInlineFormatV1 as F;
    let codec = RichFormatsJsonCodec::new(context()?);
    for (kind, property, minimum, maximum) in [
        (F::TextColor, "breditor-inline/rgb24", 0, 0x00ff_ffff),
        (F::BackgroundColor, "breditor-inline/rgb24", 0, 0x00ff_ffff),
        (F::TextSize, "breditor-inline/pixels", 8, 96),
        (F::FontFamily, "breditor-inline/family", 1, 4),
    ] {
        for value in [minimum, maximum] {
            let input = json!([literal(kind, json!({property:value}))]).to_string();
            assert_eq!(
                serde_json::from_str::<Value>(&codec.encode(&codec.decode(&input)?)?)?,
                serde_json::from_str::<Value>(&input)?
            );
        }
        for value in [minimum - 1, maximum + 1] {
            assert!(
                codec.decode(&json!([literal(kind, json!({property:value}))]).to_string()).is_err()
            );
        }
        for properties in
            [json!({}), json!({property:"16"}), json!({property:minimum,"example/extra":true})]
        {
            assert!(codec.decode(&json!([literal(kind, properties)]).to_string()).is_err());
        }
    }
    // Native admission applies the frozen safeLinkV1 stored-value subset to link targets.
    let link = |href: &str, new_window: bool| {
        json!([literal(
            F::Link,
            json!({"breditor-inline/href":href,"breditor-inline/new-window":new_window})
        )])
        .to_string()
    };
    let longest = format!("https://example.com/{}", "a".repeat(2048 - 20));
    assert_eq!(longest.len(), 2048);
    for href in ["https://example.com/", "http://example.test/a?b=1#c", longest.as_str()] {
        assert!(codec.decode(&link(href, true)).is_ok(), "{href}");
    }
    let too_long = format!("{longest}a");
    for href in [
        "",
        "x",
        "javascript:kept-as-data",
        "JavaScript:alert(1)",
        "data:text/html,x",
        "mailto:a@example.com",
        "/relative",
        "#intro",
        "//example.com/",
        "https://example.com",
        "HTTPS://example.com/",
        "https://例え.jp/",
        too_long.as_str(),
    ] {
        assert!(codec.decode(&link(href, false)).is_err(), "{href}");
    }
    assert!(
        codec
            .decode(
                &json!([literal(
                    F::Link,
                    json!({"breditor-inline/href":"x","breditor-inline/new-window":1})
                )])
                .to_string()
            )
            .is_err()
    );
    assert!(
        codec
            .decode(
                &json!([literal(F::Link, json!({"breditor-inline/href":"https://example.test/"}))])
                    .to_string()
            )
            .is_err()
    );
    for kind in
        [F::Strong, F::Italic, F::Underline, F::Strike, F::Code, F::Subscript, F::Superscript]
    {
        assert!(codec.decode(&json!([literal(kind, json!({}))]).to_string()).is_ok());
    }
    // Both literals remain independently representable; a future exclusive control
    // must make its removal/addition explicit rather than changing admission rules.
    assert!(
        codec
            .decode(
                &json!([literal(F::Subscript, json!({})), literal(F::Superscript, json!({}))])
                    .to_string()
            )
            .is_ok()
    );
    Ok(())
}

#[test]
fn applications_compose_dependencies_before_resolution_and_duplicate_claims_reject() -> Result {
    let standard = standard_inline_extension_v1();
    let app = ExtensionManifest::try_new_with_inline_formats(
        ExtensionId::new(name("example/review")?, ExtensionVersion::one()),
        vec![standard.id().clone()],
        vec![],
        vec![InlineFormatSpecV1::new(name("example/review")?, PersistedTypeRevision::one())],
    )?;
    assert!(schema(vec![app.clone()]).is_err());
    assert!(schema(vec![app.clone(), standard.clone()]).is_ok());
    assert_eq!(
        schema(vec![standard.clone(), app.clone()])?.fingerprint(),
        schema(vec![app, standard.clone()])?.fingerprint()
    );
    assert!(schema(vec![standard.clone(), standard]).is_err());
    let claim = ExtensionManifest::try_new_with_inline_formats(
        ExtensionId::new(name("example/conflict")?, ExtensionVersion::one()),
        vec![],
        vec![],
        vec![InlineFormatSpecV1::new(
            StandardInlineFormatV1::Italic.kind(),
            PersistedTypeRevision::one(),
        )],
    )?;
    assert!(schema(vec![standard_inline_extension_v1(), claim]).is_err());
    Ok(())
}

#[test]
fn preset_pending_typing_has_exact_history_and_cannot_be_restored_as_the_plain_schema() -> Result {
    let context = context()?;
    let input=json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/standard-rich","version":1},"schemaFingerprint":context.schema().fingerprint().to_string(),"root":serde_json::from_str::<Value>(include_str!("fixtures/rich-local-root.json"))?}).to_string();
    let document = RichDocument::try_admit(
        context.schema(),
        DocumentJsonCodecV2::new(context.schema().clone()).decode(&input)?,
        context.limits(),
    )?;
    let point =
        RichTextPoint::new(BlockId::try_new("caption")?, TextOffset::try_new(1)?, Affinity::After);
    let mut owner = RichLocalSession::try_new(
        context.clone(),
        document,
        Some(RichSelectionKind::TextRange { anchor: point.clone(), focus: point }),
        HistoryCapacity::try_new(20)?,
    )?;
    let formats=RichFormatsJsonCodec::new(context.clone()).decode(&json!([literal(StandardInlineFormatV1::Link,json!({"breditor-inline/href":"https://example.test/","breditor-inline/new-window":true})),literal(StandardInlineFormatV1::TextSize,json!({"breditor-inline/pixels":24}))]).to_string())?;
    owner.set_pending_formats(&owner.snapshot(), Some(formats))?;
    owner.insert_plain_text(&owner.snapshot(), "日本🙂")?;
    let codec = RichSessionJsonCodec::new(context.clone());
    let saved = codec.encode(&owner)?;
    let mut restored = codec.decode(&saved)?;
    owner.undo(&owner.snapshot())?;
    restored.undo(&restored.snapshot())?;
    assert_eq!(codec.encode(&owner)?, codec.encode(&restored)?);
    owner.redo(&owner.snapshot())?;
    restored.redo(&restored.snapshot())?;
    assert_eq!(codec.encode(&owner)?, codec.encode(&restored)?);
    let plain =
        RichSessionJsonCodec::new(EditorContext::new(schema(vec![])?, DocumentLimits::default()));
    assert!(plain.decode(&saved).is_err());
    Ok(())
}

fn script_owner(selection: (u64, u64)) -> Result<(EditorContext, RichLocalSession)> {
    use StandardInlineFormatV1 as F;
    script_owner_with(
        &[
            ("ab", &[F::Subscript]),
            ("cd", &[F::Superscript]),
            // A stored conflict still admits: the grammar is unchanged and never normalized.
            ("ef", &[F::Subscript, F::Superscript]),
            ("gh", &[]),
        ],
        selection,
    )
}
fn script_owner_with(
    runs: &[(&str, &[StandardInlineFormatV1])],
    selection: (u64, u64),
) -> Result<(EditorContext, RichLocalSession)> {
    let context = context()?;
    let run = |text: &str, kinds: &[StandardInlineFormatV1]| json!({"kind":"text","text":text,"formats":kinds.iter().map(|k| literal(*k, json!({}))).collect::<Vec<_>>()});
    let children: Vec<Value> = runs.iter().map(|(text, kinds)| run(text, kinds)).collect();
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"d"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":children}
    ]});
    let input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/standard-rich","version":1},"schemaFingerprint":context.schema().fingerprint().to_string(),"root":root}).to_string();
    let document = RichDocument::try_admit(
        context.schema(),
        DocumentJsonCodecV2::new(context.schema().clone()).decode(&input)?,
        context.limits(),
    )?;
    let point = |offset: u64| -> Result<RichTextPoint> {
        Ok(RichTextPoint::new(
            BlockId::try_new("p")?,
            TextOffset::try_new(offset)?,
            Affinity::After,
        ))
    };
    let owner = RichLocalSession::try_new(
        context.clone(),
        document,
        Some(RichSelectionKind::TextRange {
            anchor: point(selection.0)?,
            focus: point(selection.1)?,
        }),
        HistoryCapacity::try_new(20)?,
    )?;
    Ok((context, owner))
}
fn script_state(
    context: &EditorContext,
    owner: &RichLocalSession,
) -> Result<StandardScriptStateV1> {
    let state = owner.state();
    Ok(inspect_standard_script_v1(
        context,
        state.document(),
        state.selection(),
        state.pending_formats(),
    )?)
}

#[test]
fn stored_script_conflicts_load_and_read_as_mixed_while_exclusive_runs_read_exactly() -> Result {
    use StandardScriptStateV1 as S;
    const BOTH: S = S::Mixed { conflicting: true, subscript: true, superscript: true };
    for (range, expected) in [
        ((0, 2), S::Subscript),
        ((2, 4), S::Superscript),
        ((4, 6), BOTH),
        ((6, 8), S::Baseline),
        ((0, 4), S::Mixed { conflicting: false, subscript: true, superscript: true }),
        ((3, 5), BOTH),
        ((8, 0), BOTH),
        // A caret inside the stored conflict inherits both literals.
        ((5, 5), BOTH),
        ((1, 1), S::Subscript),
    ] {
        let (context, owner) = script_owner(range)?;
        assert_eq!(script_state(&context, &owner)?, expected, "{range:?}");
    }
    // The independent per-kind reads stay unchanged: both kinds are present on the conflict.
    let (context, owner) = script_owner((4, 6))?;
    let state = owner.state();
    for kind in [StandardInlineFormatV1::Subscript, StandardInlineFormatV1::Superscript] {
        assert!(matches!(
            inspect_selection_format(
                &context,
                state.document(),
                state.selection(),
                None,
                &kind.kind()
            )?,
            RichInlineFormatState::Uniform(_)
        ));
    }
    Ok(())
}

#[test]
fn exclusive_script_switch_is_one_undo_step_for_ranges_and_one_pending_change_for_carets() -> Result
{
    use StandardInlineFormatV1 as F;
    use StandardScriptStateV1 as S;
    let (context, mut owner) = script_owner((0, 2))?;
    let codec = RichFormatsJsonCodec::new(context.clone());
    let formats = codec.decode(
        &json!([literal(F::Subscript, json!({})), literal(F::Superscript, json!({}))]).to_string(),
    )?;
    let sub = formats.get(&F::Subscript.kind()).ok_or("sub")?.clone();
    let sup = formats.get(&F::Superscript.kind()).ok_or("sup")?.clone();
    let before = owner.undo_depth();
    // The control intent: remove the opposite script and set the requested one together.
    owner.change_selection_formats(
        &owner.snapshot(),
        &[
            RichSelectionFormatChange::Remove(sub.clone()),
            RichSelectionFormatChange::Set(sup.clone()),
        ],
    )?;
    assert_eq!(script_state(&context, &owner)?, S::Superscript);
    assert_eq!(owner.undo_depth(), before + 1);
    owner.undo(&owner.snapshot())?;
    assert_eq!(script_state(&context, &owner)?, S::Subscript);
    owner.redo(&owner.snapshot())?;
    assert_eq!(script_state(&context, &owner)?, S::Superscript);
    // A stored conflict normalizes to the requested script in one step.
    let (conflict_context, mut conflicted) = script_owner((4, 6))?;
    let depth = conflicted.undo_depth();
    conflicted.change_selection_formats(
        &conflicted.snapshot(),
        &[
            RichSelectionFormatChange::Remove(sup.clone()),
            RichSelectionFormatChange::Set(sub.clone()),
        ],
    )?;
    assert_eq!(script_state(&conflict_context, &conflicted)?, S::Subscript);
    assert_eq!(conflicted.undo_depth(), depth + 1);
    // Caret: the same intent only replaces pending formats, never history.
    let (caret_context, mut caret) = script_owner((1, 1))?;
    let depth = caret.undo_depth();
    caret.change_selection_formats(
        &caret.snapshot(),
        &[RichSelectionFormatChange::Remove(sub), RichSelectionFormatChange::Set(sup)],
    )?;
    assert_eq!(script_state(&caret_context, &caret)?, S::Superscript);
    assert_eq!(caret.undo_depth(), depth);
    Ok(())
}

#[test]
fn partial_script_selections_report_which_scripts_appear_without_a_conflict() -> Result {
    use StandardInlineFormatV1 as F;
    use StandardScriptStateV1 as S;
    let mixed = |subscript, superscript| S::Mixed { conflicting: false, subscript, superscript };
    // "ab" subscript, "cd" baseline, "ef" superscript: no run carries both literals.
    let runs: &[(&str, &[F])] = &[("ab", &[F::Subscript]), ("cd", &[]), ("ef", &[F::Superscript])];
    for (range, expected) in [
        // Partly sub, partly super, partly neither, in either direction.
        ((1, 5), mixed(true, true)),
        ((6, 0), mixed(true, true)),
        // Partly sub and partly neither: superscript is absent, not mixed.
        ((0, 3), mixed(true, false)),
        // Partly neither and partly super: subscript is absent.
        ((3, 6), mixed(false, true)),
        ((2, 4), S::Baseline),
        ((4, 6), S::Superscript),
        ((0, 2), S::Subscript),
    ] {
        let (context, owner) = script_owner_with(runs, range)?;
        assert_eq!(script_state(&context, &owner)?, expected, "{range:?}");
    }
    Ok(())
}

#[test]
fn collapsed_caret_reads_pending_script_formats_exactly() -> Result {
    use StandardInlineFormatV1 as F;
    use StandardScriptStateV1 as S;
    let runs: &[(&str, &[F])] = &[("ab", &[F::Subscript]), ("cd", &[]), ("ef", &[F::Superscript])];
    let decode = |context: &EditorContext, kinds: &[F]| {
        RichFormatsJsonCodec::new(context.clone()).decode(
            &Value::Array(kinds.iter().map(|k| literal(*k, json!({}))).collect()).to_string(),
        )
    };
    for (offset, pending, expected) in [
        // Without pending formats the caret inherits its run (affinity After reads the left run).
        (1, None, S::Subscript),
        (3, None, S::Baseline),
        (5, None, S::Superscript),
        // A pending set replaces the inherited formats entirely.
        (3, Some(&[F::Subscript][..]), S::Subscript),
        (1, Some(&[F::Superscript][..]), S::Superscript),
        // An explicit empty override inside a script run reads as baseline.
        (5, Some(&[][..]), S::Baseline),
        // A pending set carrying both literals is a conflict, exactly as a stored run.
        (
            3,
            Some(&[F::Subscript, F::Superscript][..]),
            S::Mixed { conflicting: true, subscript: true, superscript: true },
        ),
    ] {
        let (context, mut owner) = script_owner_with(runs, (offset, offset))?;
        if let Some(kinds) = pending {
            owner.set_pending_formats(&owner.snapshot(), Some(decode(&context, kinds)?))?;
        }
        let depth = owner.undo_depth();
        assert_eq!(script_state(&context, &owner)?, expected, "{offset} {pending:?}");
        // The read publishes nothing and records no history.
        assert_eq!(owner.undo_depth(), depth);
    }
    Ok(())
}

#[test]
fn combined_script_state_encodes_one_closed_versioned_read() -> Result {
    use StandardScriptStateV1 as S;
    let context = context()?;
    let encode = |value: S| -> Result<Value> {
        Ok(serde_json::from_str(&encode_standard_script_state_v1(&context, &value)?)?)
    };
    let read = encode(S::Mixed { conflicting: false, subscript: true, superscript: false })?;
    assert_eq!(read["format"], STANDARD_SCRIPT_STATE_FORMAT);
    assert_eq!(read["formatVersion"], STANDARD_SCRIPT_STATE_VERSION);
    assert_eq!(read["schema"]["name"], "example/standard-rich");
    assert_eq!(read["schema"]["fingerprint"], context.schema().fingerprint().to_string());
    assert_eq!(
        read["state"],
        json!({"kind":"mixed","conflicting":false,"subscript":true,"superscript":false})
    );
    for (value, kind) in [
        (S::Unavailable, "unavailable"),
        (S::Baseline, "baseline"),
        (S::Subscript, "subscript"),
        (S::Superscript, "superscript"),
    ] {
        assert_eq!(encode(value)?["state"], json!({ "kind": kind }));
    }
    // Contradictory caller-built values and a profile without the preset reject.
    for value in [
        S::Mixed { conflicting: true, subscript: true, superscript: false },
        S::Mixed { conflicting: false, subscript: false, superscript: false },
    ] {
        assert!(encode_standard_script_state_v1(&context, &value).is_err());
    }
    let plain = EditorContext::new(schema(vec![])?, DocumentLimits::default());
    assert!(encode_standard_script_state_v1(&plain, &S::Baseline).is_err());
    Ok(())
}

/// The combined read never disagrees with the two independent per-kind reads it replaces.
#[test]
fn combined_script_read_agrees_with_per_kind_reads_over_a_selection_matrix() -> Result {
    use StandardInlineFormatV1 as F;
    use StandardScriptStateV1 as S;
    // Presence of `kind` per the combined value; `None` when the read is unavailable.
    let present = |state: S, kind: F| match state {
        S::Unavailable => None,
        S::Baseline => Some(false),
        S::Subscript => Some(kind == F::Subscript),
        S::Superscript => Some(kind == F::Superscript),
        S::Mixed { subscript, superscript, .. } => {
            Some(if kind == F::Subscript { subscript } else { superscript })
        }
    };
    let exact = |state: S, kind: F| {
        state == if kind == F::Subscript { S::Subscript } else { S::Superscript }
    };
    let orders: [&[(&str, &[F])]; 3] = [
        &[
            ("ab", &[F::Subscript]),
            ("cd", &[F::Superscript]),
            ("ef", &[F::Subscript, F::Superscript]),
            ("gh", &[]),
        ],
        &[
            ("ab", &[]),
            ("cd", &[F::Subscript]),
            ("ef", &[F::Subscript, F::Superscript]),
            ("gh", &[F::Superscript]),
        ],
        &[
            ("ab", &[F::Subscript, F::Superscript]),
            ("cd", &[F::Subscript]),
            ("ef", &[]),
            ("gh", &[F::Subscript, F::Superscript]),
        ],
    ];
    let mut checked = 0;
    for runs in orders {
        for anchor in 0..=8 {
            for focus in 0..=8 {
                let (context, owner) = script_owner_with(runs, (anchor, focus))?;
                let state = owner.state();
                let combined = script_state(&context, &owner)?;
                let mut uniform = Vec::new();
                for kind in [F::Subscript, F::Superscript] {
                    let single = inspect_selection_format(
                        &context,
                        state.document(),
                        state.selection(),
                        state.pending_formats(),
                        &kind.kind(),
                    )?;
                    let at = format!("{anchor}..{focus} {kind:?}: {combined:?} vs {single:?}");
                    let expected = match &single {
                        RichInlineFormatState::Unavailable => None,
                        RichInlineFormatState::Unset => Some(false),
                        RichInlineFormatState::Uniform(_) => Some(true),
                        RichInlineFormatState::Mixed { .. } => {
                            assert!(matches!(combined, S::Mixed { .. }), "{at}");
                            Some(true)
                        }
                    };
                    assert_eq!(present(combined, kind), expected, "{at}");
                    if exact(combined, kind) {
                        assert!(matches!(single, RichInlineFormatState::Uniform(_)), "{at}");
                    }
                    uniform.push(matches!(single, RichInlineFormatState::Uniform(_)));
                }
                // Both kinds present everywhere is only possible through a stored conflict.
                if uniform == [true, true] {
                    assert_eq!(
                        combined,
                        S::Mixed { conflicting: true, subscript: true, superscript: true }
                    );
                }
                checked += 1;
            }
        }
    }
    assert_eq!(checked, 3 * 81);
    // No selection: both reads are unavailable.
    let (context, owner) = script_owner((0, 2))?;
    let document = owner.state().document();
    assert_eq!(inspect_standard_script_v1(&context, document, None, None)?, S::Unavailable);
    for kind in [F::Subscript, F::Superscript] {
        assert!(matches!(
            inspect_selection_format(&context, document, None, None, &kind.kind())?,
            RichInlineFormatState::Unavailable
        ));
    }
    Ok(())
}

/// The shared safeLinkV1 table, run against native inline-link admission: a stored link
/// target is admitted exactly when the frozen stored-value check admits it (the canonical
/// spelling itself, plus stored-only `xn--` targets flagged `stored`).
#[test]
fn native_inline_link_admission_matches_the_shared_safe_link_table() -> Result {
    let table: Value =
        serde_json::from_str(include_str!("../src/rich_content/safe_link_href_v1_cases.json"))?;
    let codec = RichFormatsJsonCodec::new(context()?);
    let cases = table["cases"].as_array().ok_or("cases")?;
    assert!(cases.len() > 100);
    for case in cases {
        let input = case["input"].as_str().ok_or("input")?;
        let canonical = case["admitted"].as_str() == Some(input);
        let stored = case.get("stored").and_then(Value::as_bool).unwrap_or(canonical);
        let literal = json!([literal(
            StandardInlineFormatV1::Link,
            json!({"breditor-inline/href":input,"breditor-inline/new-window":false})
        )])
        .to_string();
        assert_eq!(codec.decode(&literal).is_ok(), stored, "{input:?}");
    }
    Ok(())
}
