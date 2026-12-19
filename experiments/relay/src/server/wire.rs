//! Strict bounded request envelopes. Writer authority is connection state, never a submission field.
use crate::{Error, Result, Role};
use serde::Deserialize;
use serde_json::{Value, json};

pub(super) const MAX_MESSAGE: usize = 6 * 1024 * 1024;
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Request {
    Authenticate {
        principal: String,
        token: String,
        #[serde(default)]
        capabilities: Vec<String>,
    },
    Register,
    Resume {
        writer: String,
        credential: String,
    },
    Submit {
        group: String,
        #[serde(default, rename = "assetPublicationV1")]
        asset_publication_v1: bool,
    },
    Sync,
    Presence {
        sequence: String,
        frame: String,
        /// Optional whiteboard object-selection sidecar; older clients never send it.
        #[serde(default)]
        whiteboard: Option<String>,
    },
    DocumentPresence {
        sequence: String,
        frame: String,
        /// Optional whiteboard object-selection sidecar; older clients never send it.
        #[serde(default)]
        whiteboard: Option<String>,
    },
    Clock {
        writer: String,
    },
    Grant {
        principal: String,
        role: Option<Role>,
    },
    RegisterObserver,
    ResumeObserver {
        writer: String,
        credential: String,
    },
    ReviewRegister {
        actor: breditor_collab_feasibility::review::ReviewActorId,
    },
    ReviewRegisterObserver {
        actor: breditor_collab_feasibility::review::ReviewActorId,
    },
    ReviewResumeObserver {
        actor: breditor_collab_feasibility::review::ReviewActorId,
        credential: String,
    },
    ReviewResume {
        actor: breditor_collab_feasibility::review::ReviewActorId,
        credential: String,
    },
    ReviewSubmit {
        frame: String,
    },
    ReviewSync {
        cursor: Option<crate::ReviewCursor>,
    },
    ReviewClock {
        actor: breditor_collab_feasibility::review::ReviewActorId,
    },
    ReviewCursorProof {
        cursor: crate::ReviewCursor,
    },
    ReviewGrant {
        principal: String,
        role: Option<crate::ReviewRole>,
    },
    SuggestionPublish {
        binding: String,
        packet: String,
    },
    SuggestionDecide {
        decision: crate::SuggestionDecisionRequest,
    },
    SuggestionSync {
        binding: String,
        cursor: Option<crate::DocumentSuggestionsCursor>,
    },
    SuggestionRead {
        binding: String,
        #[serde(rename = "suggestionId")]
        suggestion_id: String,
    },
    SuggestionPacket {
        binding: String,
        #[serde(rename = "suggestionId")]
        suggestion_id: String,
    },
    SuggestionGrant {
        principal: String,
        role: Option<crate::SuggestionRole>,
    },
    SuggestionRevisionPublish {
        revision: crate::SuggestionRevisionRequest,
    },
    SuggestionRevisionSync {
        binding: String,
        cursor: Option<crate::SuggestionRevisionsCursor>,
    },
    SuggestionRevisionRead {
        binding: String,
        #[serde(rename = "revisionId")]
        revision_id: String,
    },
    SuggestionRevisionPacket {
        binding: String,
        #[serde(rename = "revisionId")]
        revision_id: String,
    },
    SuggestionRevisionSuccessor {
        binding: String,
        #[serde(rename = "suggestionId")]
        suggestion_id: String,
    },
    RootSetManifestEnable {
        set: String,
    },
    RootSetManifestRead,
    RootSetManifestApply {
        binding: String,
        operation: crate::RootSetManifestOperation,
    },
}
impl Request {
    /// Whether `isolation.edits` rehearses the request on the room's mirror worker (and so a
    /// document-server tenant whose inputs keep crashing or hanging workers is refused it).
    pub(super) fn rehearsed(&self) -> bool {
        matches!(
            self,
            Self::Submit { .. }
                | Self::Presence { .. }
                | Self::DocumentPresence { .. }
                | Self::SuggestionPublish { .. }
                | Self::SuggestionRevisionPublish { .. }
                | Self::ReviewSubmit { .. }
        )
    }
    /// Whether the request may append to the room log (and so is gated by a document-server
    /// tenant byte quota). Only requests known to be read-only, or in-memory presence, say no;
    /// every other (and every future) request counts as a write.
    pub(super) fn grows_storage(&self) -> bool {
        !matches!(
            self,
            Self::Authenticate { .. }
                | Self::Sync
                | Self::Presence { .. }
                | Self::DocumentPresence { .. }
                | Self::Clock { .. }
                | Self::ReviewSync { .. }
                | Self::ReviewClock { .. }
                | Self::ReviewCursorProof { .. }
                | Self::SuggestionSync { .. }
                | Self::SuggestionRead { .. }
                | Self::SuggestionPacket { .. }
                | Self::SuggestionRevisionSync { .. }
                | Self::SuggestionRevisionRead { .. }
                | Self::SuggestionRevisionPacket { .. }
                | Self::SuggestionRevisionSuccessor { .. }
                | Self::RootSetManifestRead
        )
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Envelope {
    format: String,
    format_version: u32,
    pub id: String,
    pub request: Request,
}
impl Envelope {
    pub fn decode(input: &str) -> Result<Self> {
        if input.len() > MAX_MESSAGE {
            return Err(Error::Contract("relay message budget"));
        }
        let e: Self = serde_json::from_str(input)?;
        if e.format != "breditor/relay"
            || e.format_version != 1
            || e.id.is_empty()
            || e.id.len() > 64
            || e.id.chars().any(char::is_control)
        {
            return Err(Error::Contract("relay envelope"));
        }
        Ok(e)
    }
}
pub(super) fn reply(id: Option<&str>, result: &Value) -> String {
    json!({"format":"breditor/relay","formatVersion":1,"id":id,"result":result}).to_string()
}
pub(super) fn error(error: &Error) -> Value {
    if let Error::RasterBytesRequired(assets) = error {
        return json!({"kind":"error","code":"group_rejected","reason":"asset_bytes_required","assets":assets});
    }
    if matches!(error, Error::Core(breditor_collab_feasibility::Error::Restricted)) {
        return json!({"kind":"error","code":"group_rejected","reason":"restricted"});
    }
    json!({"kind":"error","code":error_code(error)})
}

/// The closed public code for an error class.
pub(super) fn error_code(error: &Error) -> &'static str {
    // Never echo tokens, raw engine payloads, filesystem paths or internal parse diagnostics.
    match error {
        Error::Permission => "permission_denied",
        Error::Lease => "lease_rejected",
        Error::NeedsRecovery | Error::Io(_) | Error::Locked => "storage_unavailable",
        Error::Entropy => "entropy_unavailable",
        Error::RasterBytesRequired(_) | Error::Core(_) | Error::Review(_) => "group_rejected",
        Error::Contract(_) | Error::Json(_) => "invalid_request",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requests_bind_versions_and_never_accept_payload_writer_authority() -> Result<()> {
        let good = json!({"format":"breditor/relay","formatVersion":1,"id":"1","request":{"kind":"submit","group":"opaque"}});
        Envelope::decode(&good.to_string())?;
        for variant in 0..4 {
            let mut value = good.clone();
            match variant {
                0 => value["formatVersion"] = json!(2),
                1 => value["id"] = json!(""),
                2 => value["request"]["writer"] = json!("other"),
                _ => value["request"]["lease"] = json!("forged"),
            }
            assert!(Envelope::decode(&value.to_string()).is_err());
        }
        assert_eq!(error(&Error::Permission), json!({"kind":"error","code":"permission_denied"}));
        let review = json!({"format":"breditor/relay","formatVersion":1,"id":"review","request":{"kind":"reviewSubmit","frame":"opaque"}});
        Envelope::decode(&review.to_string())?;
        for field in ["principal", "actor", "source", "role", "lease"] {
            let mut claimed = review.clone();
            claimed["request"][field] = json!("not connection authority");
            assert!(Envelope::decode(&claimed.to_string()).is_err());
        }
        let decision = json!({"format":"breditor/relay","formatVersion":1,"id":"choice","request":{"kind":"suggestionDecide","decision":{"binding":"lane","suggestionId":"proposal","decision":"accept"}}});
        Envelope::decode(&decision.to_string())?;
        for field in ["principal", "writer", "acceptingWriter", "lease", "effect", "frame"] {
            let mut claimed = decision.clone();
            claimed["request"][field] = json!("not connection authority");
            assert!(Envelope::decode(&claimed.to_string()).is_err());
            let mut nested = decision.clone();
            nested["request"]["decision"][field] = json!("not connection authority");
            assert!(Envelope::decode(&nested.to_string()).is_err());
        }
        Ok(())
    }
}
