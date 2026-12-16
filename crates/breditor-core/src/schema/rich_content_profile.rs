//! Sealed rich AST admission; no existing editing capability is broadened.

use super::{
    ChildConstraint, ChildKind, CompiledSchema, CompiledSchemaDefinition, CompilerLimits,
    DeclarationOwner, ElementSpec, ExtensionSet, PersistedTypeRevision, QualifiedName,
    SchemaCompilationError, SchemaId, SchemaSpec, base_spec, base_text_profile_spec, compile,
};
use crate::schema::child_grammar::ChildGroup;

// Change this revision whenever a property, cross-node or canonicality law
// changes. It is encoded by compiler contract 6, leaving contracts 1–5 exact.
const RICH_RULE_REVISION: u32 = 1;

pub(super) fn name(local: &str) -> QualifiedName {
    QualifiedName::try_new(format!("breditor/{local}"))
        .unwrap_or_else(|_| unreachable!("trusted rich element name"))
}

fn flow(include_tables: bool) -> ChildConstraint {
    let mut kinds = ["paragraph", "heading", "bullet-list", "ordered-list", "image"]
        .map(|local| ChildKind::Element(name(local)))
        .to_vec();
    if include_tables {
        kinds.push(ChildKind::Element(name("table")));
    }
    ChildConstraint { groups: vec![ChildGroup { kinds, minimum: 1, maximum: None }] }
}

pub(super) fn with_rich_content(mut spec: SchemaSpec) -> SchemaSpec {
    spec.rich_content_contract = Some(RICH_RULE_REVISION);
    spec.elements[0].children = flow(true);
    // Rich validation supplies closed typed property rules, including heading
    // rank and ordered start, instead of the legacy one-integer contract.
    for element in &mut spec.elements {
        element.allows_properties = true;
        element.property_contract = None;
    }
    for (local, children) in [
        ("heading", ChildConstraint::repeated(ChildKind::Text, 0, None)),
        ("bullet-list", ChildConstraint::repeated(ChildKind::Element(name("list-item")), 1, None)),
        ("ordered-list", ChildConstraint::repeated(ChildKind::Element(name("list-item")), 1, None)),
        // The rich rule separately requires the first child to be a text block.
        // A single group permits subsequent paragraphs as well as nested lists.
        ("list-item", flow(true)),
        ("table", ChildConstraint::repeated(ChildKind::Element(name("table-row")), 0, Some(256))),
        (
            "table-row",
            ChildConstraint::repeated(ChildKind::Element(name("table-cell")), 0, Some(128)),
        ),
        ("table-cell", flow(false)),
        ("image", ChildConstraint::repeated(ChildKind::Element(name("paragraph")), 0, Some(1))),
    ] {
        spec.elements.push(ElementSpec {
            kind: name(local),
            owner: DeclarationOwner::Breditor,
            revision: PersistedTypeRevision::one(),
            allows_properties: true,
            property_contract: None,
            allows_entity_id: false,
            children,
        });
    }
    spec
}

pub(in crate::schema) fn compile_rich_content_profile(
    schema_id: SchemaId,
    extensions: &ExtensionSet,
) -> Result<CompiledSchema, SchemaCompilationError> {
    let spec = with_rich_content(base_text_profile_spec(schema_id, extensions)?);
    compile(spec, CompilerLimits::default()).map_err(|_| SchemaCompilationError::InternalInvariant)
}

#[cfg(test)]
pub(in crate::schema) fn supports_rich_content(definition: &CompiledSchemaDefinition) -> bool {
    rich_content_revision(definition).is_some()
}

pub(in crate::schema) fn rich_content_revision(
    definition: &CompiledSchemaDefinition,
) -> Option<u32> {
    if super::text_block_profile::supports_structural_profile(
        definition,
        &with_rich_content(base_spec()),
    ) {
        Some(1)
    } else if super::text_block_profile::supports_structural_profile(
        definition,
        &super::rich_content_profile_v2::specification(base_spec()),
    ) {
        Some(2)
    } else if super::text_block_profile::supports_structural_profile(
        definition,
        &super::rich_content_profile_v3::specification(base_spec()),
    ) {
        Some(3)
    } else if super::text_block_profile::supports_structural_profile(
        definition,
        &super::rich_content_profile_v4::specification(base_spec()),
    ) {
        Some(4)
    } else if super::text_block_profile::supports_structural_profile(
        definition,
        &super::rich_content_profile_v5::specification(base_spec()),
    ) {
        Some(5)
    } else if super::text_block_profile::supports_structural_profile(
        definition,
        &super::rich_content_profile_v6::specification(base_spec()),
    ) {
        Some(6)
    } else {
        None
    }
}

pub(in crate::schema) fn compile_rich_content_profile_v2(
    schema_id: SchemaId,
    extensions: &ExtensionSet,
) -> Result<CompiledSchema, SchemaCompilationError> {
    let spec = super::rich_content_profile_v2::specification(base_text_profile_spec(
        schema_id, extensions,
    )?);
    compile(spec, CompilerLimits::default()).map_err(|_| SchemaCompilationError::InternalInvariant)
}

pub(in crate::schema) fn compile_rich_content_profile_v3(
    schema_id: SchemaId,
    extensions: &ExtensionSet,
) -> Result<CompiledSchema, SchemaCompilationError> {
    let spec = super::rich_content_profile_v3::specification(base_text_profile_spec(
        schema_id, extensions,
    )?);
    compile(spec, CompilerLimits::default()).map_err(|_| SchemaCompilationError::InternalInvariant)
}

pub(in crate::schema) fn compile_rich_content_profile_v4(
    schema_id: SchemaId,
    extensions: &ExtensionSet,
) -> Result<CompiledSchema, SchemaCompilationError> {
    // V4 adds native formats, so the extension share of the 256-format ceiling shrinks.
    let maximum = super::MAX_BASE_TEXT_EXTENSION_INLINE_FORMATS
        - super::rich_content_profile_v4::NATIVE_INLINE_FORMATS;
    let actual = extensions.manifests().fold(0_u32, |total, manifest| {
        total.saturating_add(u32::try_from(manifest.inline_formats().len()).unwrap_or(u32::MAX))
    });
    if actual > maximum {
        return Err(SchemaCompilationError::TooManyInlineFormats { actual, maximum });
    }
    let spec = super::rich_content_profile_v4::specification(base_text_profile_spec(
        schema_id, extensions,
    )?);
    compile(spec, CompilerLimits::default()).map_err(|_| SchemaCompilationError::InternalInvariant)
}

pub(in crate::schema) fn compile_rich_content_profile_v5(
    schema_id: SchemaId,
    extensions: &ExtensionSet,
) -> Result<CompiledSchema, SchemaCompilationError> {
    // V5 has exactly V4's native formats, so the same extension share of the ceiling.
    let maximum = super::MAX_BASE_TEXT_EXTENSION_INLINE_FORMATS
        - super::rich_content_profile_v4::NATIVE_INLINE_FORMATS;
    let actual = extensions.manifests().fold(0_u32, |total, manifest| {
        total.saturating_add(u32::try_from(manifest.inline_formats().len()).unwrap_or(u32::MAX))
    });
    if actual > maximum {
        return Err(SchemaCompilationError::TooManyInlineFormats { actual, maximum });
    }
    let spec = super::rich_content_profile_v5::specification(base_text_profile_spec(
        schema_id, extensions,
    )?);
    compile(spec, CompilerLimits::default()).map_err(|_| SchemaCompilationError::InternalInvariant)
}

pub(in crate::schema) fn compile_rich_content_profile_v6(
    schema_id: SchemaId,
    extensions: &ExtensionSet,
    cross_references: Option<crate::rich_content::RichCrossReferenceGrammar>,
) -> Result<CompiledSchema, SchemaCompilationError> {
    // V6 adds five native inline formats to V4's (text direction, HTML comment anchor,
    // inline math, editable range, bookmark anchor).
    let maximum = super::MAX_BASE_TEXT_EXTENSION_INLINE_FORMATS
        - super::rich_content_profile_v4::NATIVE_INLINE_FORMATS
        - 5
        - u32::from(cross_references.is_some());
    let actual = extensions.manifests().fold(0_u32, |total, manifest| {
        total.saturating_add(u32::try_from(manifest.inline_formats().len()).unwrap_or(u32::MAX))
    });
    if actual > maximum {
        return Err(SchemaCompilationError::TooManyInlineFormats { actual, maximum });
    }
    let mut spec = super::rich_content_profile_v6::specification(base_text_profile_spec(
        schema_id, extensions,
    )?);
    if let Some(grammar) = cross_references {
        super::rich_content_profile_v6::add_cross_references(&mut spec, grammar);
    }
    compile(spec, CompilerLimits::default()).map_err(|_| SchemaCompilationError::InternalInvariant)
}
