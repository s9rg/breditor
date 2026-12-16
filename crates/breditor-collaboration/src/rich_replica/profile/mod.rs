//! Reusable compiled-schema factory. Owners retain independent codec ownership.
mod bounded;
mod configuration;
mod limits;
use super::RichReplica;
use crate::Error;
use breditor_core::{
    codec::DocumentJsonCodecV2,
    schema::{CompiledSchema, DocumentLimits},
};

/// Immutable rich grammar and tightened host budgets for separately leased writers.
///
/// The factory holds no room, writer, document, history, storage or transport.
/// The host must still acquire an exclusive writer lease before create/join/restore.
#[derive(Clone)]
pub struct SharedRichProfile {
    pub(super) codec: DocumentJsonCodecV2,
    pub(super) protocol: super::protocol::Protocol,
}
impl SharedRichProfile {
    /// Explicitly compose standard inline V1 before resolving application dependencies.
    /// # Errors
    /// Duplicate/conflicting declarations, invalid budgets or incompatible rich input reject.
    pub fn from_standard_configuration_json_v1(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile_with_standard(input, true)?;
        Self::from_schema(schema, limits)
    }
    /// Bind an already compiled rich schema without accepting caller fingerprints as proof.
    /// # Errors
    /// Rejects non-rich grammar, rich-language revisions other than V1 and budgets
    /// that widen the core defaults. Model 11 does not admit native structural V2.
    pub fn from_schema(schema: CompiledSchema, limits: DocumentLimits) -> Result<Self, Error> {
        if !schema.is_rich_content_profile() {
            return Err(Error::Contract("shared profile rich grammar"));
        }
        if schema.rich_content_revision() != Some(1) {
            return Err(Error::Contract("shared model 11 requires rich-language V1"));
        }
        limits::validate(&limits)?;
        Ok(Self {
            codec: DocumentJsonCodecV2::new(schema).with_limits(limits),
            protocol: super::protocol::Protocol::Original,
        })
    }
    /// Explicit native structural V2 profile, with causal model 12 and journal 13.
    ///
    /// This does not migrate V1 state. Browser and relay V2 support are separate
    /// capabilities; callers must not substitute this profile into V1 transports.
    /// # Errors
    /// Rejects other rich revisions and budgets that widen the core defaults.
    pub fn from_schema_v2(schema: CompiledSchema, limits: DocumentLimits) -> Result<Self, Error> {
        if schema.rich_content_revision() != Some(2) {
            return Err(Error::Contract("shared model 12 requires rich-language V2"));
        }
        limits::validate(&limits)?;
        Ok(Self {
            codec: DocumentJsonCodecV2::new(schema).with_limits(limits),
            protocol: super::protocol::Protocol::StructuralV2,
        })
    }
    /// Explicit bounded layout V3 profile, causal model 13 and journal 14.
    /// Old constructors never select or migrate to this profile.
    /// # Errors
    /// Rejects non-V3 schema and budgets that widen native defaults.
    pub fn from_schema_v3(schema: CompiledSchema, limits: DocumentLimits) -> Result<Self, Error> {
        if schema.rich_content_revision() != Some(3) {
            return Err(Error::Contract("shared model 13 requires rich-language V3"));
        }
        limits::validate(&limits)?;
        Ok(Self {
            codec: DocumentJsonCodecV2::new(schema).with_limits(limits),
            protocol: super::protocol::Protocol::LayoutV3,
        })
    }
    /// Compile explicit configuration format 3 without adding inline declarations.
    /// # Errors
    /// Rejects old/unknown configurations and invalid declarations or budgets.
    pub fn from_configuration_json_v3(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile_revision(input, false, 3)?;
        Self::from_schema_v3(schema, limits)
    }
    /// Compose the original standard inline declarations with explicit rich V3.
    /// # Errors
    /// Rejects conflicting declarations and configurations other than format 3.
    pub fn from_standard_configuration_json_v3(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile_revision(input, true, 3)?;
        Self::from_schema_v3(schema, limits)
    }
    /// Explicit frozen rich-language V4 profile, causal model 14 and journal 15.
    ///
    /// The grammar is exactly the frozen local V4 grammar (same compiler entry, rule
    /// revision and fingerprint). Old constructors never select or migrate to it.
    /// # Errors
    /// Rejects non-V4 schema and budgets that widen native defaults.
    pub fn from_schema_v4(schema: CompiledSchema, limits: DocumentLimits) -> Result<Self, Error> {
        if schema.rich_content_revision() != Some(4) {
            return Err(Error::Contract("shared model 14 requires rich-language V4"));
        }
        limits::validate(&limits)?;
        Ok(Self {
            codec: DocumentJsonCodecV2::new(schema).with_limits(limits),
            protocol: super::protocol::Protocol::LanguageV4,
        })
    }
    /// Compile explicit configuration format 4 without adding inline declarations.
    /// # Errors
    /// Rejects old/unknown configurations and invalid declarations or budgets.
    pub fn from_configuration_json_v4(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile_revision(input, false, 4)?;
        Self::from_schema_v4(schema, limits)
    }
    /// Compose the original standard inline declarations with frozen rich V4.
    /// # Errors
    /// Rejects conflicting declarations and configurations other than format 4.
    pub fn from_standard_configuration_json_v4(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile_revision(input, true, 4)?;
        Self::from_schema_v4(schema, limits)
    }
    /// Explicit rich-language V5 profile (V4 plus the `safeLinkV2` link policy), causal
    /// model 15 and journal 16.
    ///
    /// The grammar is exactly the local V5 grammar (same compiler entry, rule revision and
    /// fingerprint); every V4 conflict policy and merge repair applies unchanged. Old
    /// constructors never select or migrate to it.
    /// # Errors
    /// Rejects non-V5 schema and budgets that widen native defaults.
    pub fn from_schema_v5(schema: CompiledSchema, limits: DocumentLimits) -> Result<Self, Error> {
        if schema.rich_content_revision() != Some(5) {
            return Err(Error::Contract("shared model 15 requires rich-language V5"));
        }
        limits::validate(&limits)?;
        Ok(Self {
            codec: DocumentJsonCodecV2::new(schema).with_limits(limits),
            protocol: super::protocol::Protocol::LanguageV5,
        })
    }
    /// Compile explicit configuration format 5 without adding inline declarations.
    /// # Errors
    /// Rejects old/unknown configurations and invalid declarations or budgets.
    pub fn from_configuration_json_v5(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile_revision(input, false, 5)?;
        Self::from_schema_v5(schema, limits)
    }
    /// Compose the original standard inline declarations with rich V5.
    /// # Errors
    /// Rejects conflicting declarations and configurations other than format 5.
    pub fn from_standard_configuration_json_v5(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile_revision(input, true, 5)?;
        Self::from_schema_v5(schema, limits)
    }
    /// Explicit rich-language V6 profile (V5 plus the V1 parity grammar slices,
    /// `docs/RICH_LANGUAGE_V6.md`), causal model 16 and journal 17.
    ///
    /// The grammar is the stock local V6 grammar (same compiler entry, rule revision and
    /// fingerprint); every V5 conflict policy and merge repair applies unchanged, plus the
    /// owned V6 fields. Old constructors never select or migrate to it. The opt-in heading
    /// cross-reference grammar (slice 20) keeps model 16 and journal 17 under its own schema
    /// fingerprint, so stock V6 rooms and journals never admit it and vice versa.
    /// # Errors
    /// Rejects grammar other than V6 and budgets that widen native defaults.
    pub fn from_schema_v6(schema: CompiledSchema, limits: DocumentLimits) -> Result<Self, Error> {
        if schema.rich_content_revision() != Some(6) {
            return Err(Error::Contract("shared model 16 requires rich-language V6"));
        }
        limits::validate(&limits)?;
        Ok(Self {
            codec: DocumentJsonCodecV2::new(schema).with_limits(limits),
            protocol: super::protocol::Protocol::LanguageV6,
        })
    }
    /// Compile explicit configuration format 6 without adding inline declarations.
    /// # Errors
    /// Rejects old/unknown configurations and invalid declarations or budgets.
    pub fn from_configuration_json_v6(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile_revision(input, false, 6)?;
        Self::from_schema_v6(schema, limits)
    }
    /// Compose the original standard inline declarations with rich V6.
    /// # Errors
    /// Rejects conflicting declarations and configurations other than format 6.
    pub fn from_standard_configuration_json_v6(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile_revision(input, true, 6)?;
        Self::from_schema_v6(schema, limits)
    }
    /// Compile bounded configuration format 2 without automatically adding inline formats.
    /// # Errors
    /// Rejects V1 configuration, unknown fields and invalid declarations or budgets.
    pub fn from_configuration_json_v2(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile_revision(input, false, 2)?;
        Self::from_schema_v2(schema, limits)
    }
    /// Compose standard inline V1 declarations with structural rich-language V2.
    /// # Errors
    /// Rejects conflicting declarations and any configuration other than format 2.
    pub fn from_standard_configuration_json_v2(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile_revision(input, true, 2)?;
        Self::from_schema_v2(schema, limits)
    }
    /// Compile original bounded `breditor/shared-rich-profile` V1 configuration.
    ///
    /// Custom typed formats extend the sealed table/image/nested-flow grammar.
    /// Behavior IDs/callbacks are not declarations: shared commands address formats directly.
    /// # Errors
    /// Rejects wrong/extra fields, incompatible extension sets, reserved identities and budgets.
    pub fn from_configuration_json(input: &str) -> Result<Self, Error> {
        let (schema, limits) = configuration::compile(input)?;
        Self::from_schema(schema, limits)
    }
    /// Read the immutable compiled grammar; cloning it preserves its proof allocation.
    #[must_use]
    pub fn schema(&self) -> &CompiledSchema {
        self.codec.schema()
    }
    /// Read exact host budgets independently of the durable schema fingerprint.
    #[must_use]
    pub const fn limits(&self) -> &DocumentLimits {
        self.codec.limits()
    }
    /// Inspect the ABI/model/history/schema and full host budgets without a room owner.
    #[must_use]
    pub fn descriptor_json(&self) -> String {
        let schema = self.schema();
        let mut descriptor = serde_json::json!({"format":"breditor/shared-rich-profile-descriptor","formatVersion":1,
            "abiVersion":1,"modelVersion":self.protocol.model(),"journalVersion":self.protocol.journal(),
            "schema":{"name":schema.id().name().as_str(),"version":schema.id().version().get()},
            "schemaFingerprint":schema.fingerprint().to_string(),"limits":limits::descriptor(self.limits())});
        self.protocol.describe(&mut descriptor);
        // Slice 20: only an opt-in cross-reference grammar names its version (1 `headings-v1`,
        // 2 `targets-v1`).
        if let Some(grammar) = schema.rich_cross_reference_grammar() {
            descriptor["crossReferenceVersion"] = serde_json::json!(match grammar {
                breditor_core::rich_content::RichCrossReferenceGrammar::Headings => 1,
                breditor_core::rich_content::RichCrossReferenceGrammar::Targets => 2,
            });
        }
        descriptor.to_string()
    }
    /// Read exact typed inline declarations for a schema-bound presentation compiler.
    /// This contains no room/history or presentation callbacks and grants no authority.
    #[must_use]
    pub fn inline_catalog_json(&self) -> String {
        breditor_core::codec::encode_inline_format_catalog(self.schema())
    }
    /// Seed an admitted Document V2 using a separately leased writer identity.
    /// # Errors
    /// Rejects wrong schema, invalid content, writer identity or shared budgets.
    pub fn create(&self, document: &str, writer: String) -> Result<RichReplica, Error> {
        RichReplica::new_bound(self.codec.clone(), document, writer)
    }
    /// Join a room/model/engine/schema-bound update with a new exclusive writer.
    /// # Errors
    /// Rejects incompatible frames before importing causal engine bytes.
    pub fn join_frame(
        &self,
        room: String,
        writer: String,
        frame: &str,
    ) -> Result<RichReplica, Error> {
        let bytes = super::update_frame::decode(&self.codec, &room, frame)?;
        RichReplica::join_bound(self.codec.clone(), room, writer, bytes)
    }
    /// Replay-admit exact history after reacquiring the same writer's exclusive lease.
    /// # Errors
    /// Rejects mismatched profiles, rooms, old journals or divergent future history.
    pub fn restore(&self, room: &str, journal: &str) -> Result<RichReplica, Error> {
        RichReplica::restore_bound(self.codec.clone(), room, journal)
    }
}
