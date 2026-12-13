//! Native intent decoders take a JSON object and nothing else. Serde fills a derived struct
//! from a JSON array by position, and `deny_unknown_fields` does not stop that, so each decoder
//! here once accepted `["a","b"]` for `{"x":"a","y":"b"}` (and `[]` for an all-default patch).
//! Every test decodes the object form, then shows the same values as an array fail as JSON.
#![cfg(feature = "experimental-rich-content")]
use breditor_core::{
    codec::{
        RichBlockLayoutCodecError, RichBookmarkAnchorCodecError, RichBookmarkCodecError,
        RichFormatsCodecError, RichImageLayoutCodecError, RichImageLinkCodecError,
        RichListNumberingCodecError, RichMentionCodecError, RichTextDirectionCodecError,
        RichTextLanguageCodecError, decode_rich_block_layout_patch,
        decode_rich_bookmark_anchor_command, decode_rich_bullet_style_command,
        decode_rich_image_layout_command, decode_rich_image_link_command,
        decode_rich_list_item_value_command, decode_rich_list_numbering_command,
        decode_rich_mention, decode_rich_rename_bookmark_command,
        decode_rich_selection_format_changes, decode_rich_set_bookmark_command,
        decode_rich_text_direction_command, decode_rich_text_language_command,
    },
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    rich_content::{RichCaseChangeError, RichCaseRequest, standard_inline_extension_v1},
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    state::EditorContext,
};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn v6() -> Result<EditorContext> {
    let id = SchemaId::new(QualifiedName::try_new("example/intent")?, SchemaVersion::try_new(1)?);
    let extensions =
        ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?;
    let schema = CompiledSchema::try_compile_rich_content_profile_v6(id, &extensions)?;
    Ok(EditorContext::new(schema, DocumentLimits::default()))
}

#[test]
fn mention_refuses_an_array() -> Result {
    let c = v6()?;
    decode_rich_mention(&c, r#"{"kind":"team","id":"x-1","label":"Core","prefix":"+"}"#)?;
    let array = decode_rich_mention(&c, r#"["team","x-1","Core","+"]"#);
    assert!(matches!(array, Err(RichMentionCodecError::Json(_))));
    Ok(())
}

#[test]
fn text_language_refuses_an_array() -> Result {
    let c = v6()?;
    decode_rich_text_language_command(&c, r#"{"language":"sr-latn-rs"}"#)?;
    for array in [r#"["sr-latn-rs"]"#, "[null]"] {
        let result = decode_rich_text_language_command(&c, array);
        assert!(matches!(result, Err(RichTextLanguageCodecError::Json(_))), "{array}");
    }
    Ok(())
}

#[test]
fn text_direction_refuses_an_array() -> Result {
    let c = v6()?;
    decode_rich_text_direction_command(&c, r#"{"direction":"rtl"}"#)?;
    let array = decode_rich_text_direction_command(&c, r#"["rtl"]"#);
    assert!(matches!(array, Err(RichTextDirectionCodecError::Json(_))));
    Ok(())
}

#[test]
fn list_numbering_refuses_an_array() -> Result {
    let c = v6()?;
    decode_rich_list_numbering_command(&c, r#"{"list":"outer","style":"decimal"}"#)?;
    for array in [r#"["outer","decimal"]"#, r#"["outer"]"#] {
        let result = decode_rich_list_numbering_command(&c, array);
        assert!(matches!(result, Err(RichListNumberingCodecError::Json(_))), "{array}");
    }
    Ok(())
}

#[test]
fn bullet_style_refuses_an_array() -> Result {
    let c = v6()?;
    decode_rich_bullet_style_command(&c, r#"{"list":"bul","style":"circle"}"#)?;
    let array = decode_rich_bullet_style_command(&c, r#"["bul","circle"]"#);
    assert!(matches!(array, Err(RichListNumberingCodecError::Json(_))));
    Ok(())
}

#[test]
fn list_item_value_refuses_an_array() -> Result {
    let c = v6()?;
    decode_rich_list_item_value_command(&c, r#"{"item":"b","value":7}"#)?;
    let array = decode_rich_list_item_value_command(&c, r#"["b",7]"#);
    assert!(matches!(array, Err(RichListNumberingCodecError::Json(_))));
    Ok(())
}

#[test]
fn block_layout_patch_refuses_an_array() -> Result {
    let c = v6()?;
    decode_rich_block_layout_patch(&c, r#"{"alignment":null}"#)?;
    for array in ["[]", "[null]", r#" ["center"]"#] {
        let result = decode_rich_block_layout_patch(&c, array);
        assert!(matches!(result, Err(RichBlockLayoutCodecError::Json(_))), "{array}");
    }
    Ok(())
}

#[test]
fn bookmark_anchor_refuses_an_array() -> Result {
    let c = v6()?;
    decode_rich_bookmark_anchor_command(&c, r#"{"name":"a"}"#)?;
    let array = decode_rich_bookmark_anchor_command(&c, r#"["a"]"#);
    assert!(matches!(array, Err(RichBookmarkAnchorCodecError::Json(_))));
    Ok(())
}

#[test]
fn image_link_refuses_an_array() -> Result {
    let c = v6()?;
    decode_rich_image_link_command(&c, r#"{"image":"img","href":"https://a.com/"}"#)?;
    let array = decode_rich_image_link_command(&c, r#"["img","https://a.com/"]"#);
    assert!(matches!(array, Err(RichImageLinkCodecError::Json(_))));
    Ok(())
}

#[test]
fn set_bookmark_refuses_an_array() -> Result {
    let c = v6()?;
    decode_rich_set_bookmark_command(&c, r#"{"block":"q","name":"x"}"#)?;
    let array = decode_rich_set_bookmark_command(&c, r#"["q","x"]"#);
    assert!(matches!(array, Err(RichBookmarkCodecError::Json(_))));
    Ok(())
}

#[test]
fn rename_bookmark_refuses_an_array() -> Result {
    let c = v6()?;
    decode_rich_rename_bookmark_command(&c, r#"{"from":"a","to":"b-2"}"#)?;
    let array = decode_rich_rename_bookmark_command(&c, r#"["a","b-2"]"#);
    assert!(matches!(array, Err(RichBookmarkCodecError::Json(_))));
    Ok(())
}

#[test]
fn selection_format_changes_refuse_arrays_at_both_levels() -> Result {
    let c = v6()?;
    let strong = r#""[{\"type\":\"breditor/strong\",\"properties\":{}}]""#;
    decode_rich_selection_format_changes(
        &c,
        &format!(r#"{{"changes":[{{"kind":"set","formatsJson":{strong}}}]}}"#),
    )?;
    for array in [
        format!(r#"[[{{"kind":"set","formatsJson":{strong}}}]]"#),
        // An internally tagged change read from an array takes its first element as the tag.
        format!(r#"{{"changes":[["set",{strong}]]}}"#),
    ] {
        let result = decode_rich_selection_format_changes(&c, &array);
        assert!(matches!(result, Err(RichFormatsCodecError::Json(_))), "{array}");
    }
    Ok(())
}

#[test]
fn case_change_refuses_an_array() -> Result {
    RichCaseRequest::from_json(r#"{"change":"upper"}"#)?;
    for array in [r#"["upper"]"#, r#"["title",null,["a"]]"#] {
        assert_eq!(RichCaseRequest::from_json(array).err(), Some(RichCaseChangeError::Request));
    }
    Ok(())
}

#[test]
fn image_layout_refuses_an_array_and_a_duplicate_key() -> Result {
    let c = v6()?;
    decode_rich_image_layout_command(&c, r#"{"image":"img","layout":"wrap-end"}"#)?;
    for bad in [
        r#"["img","wrap-end"]"#,
        // Decoding through a map first let the last duplicate win silently.
        r#"{"image":"other","image":"img","layout":"wrap-end"}"#,
        r#"{"image":"img","layout":"block","layout":"wrap-end"}"#,
    ] {
        let result = decode_rich_image_layout_command(&c, bad);
        assert!(matches!(result, Err(RichImageLayoutCodecError::Json(_))), "{bad}");
    }
    Ok(())
}
