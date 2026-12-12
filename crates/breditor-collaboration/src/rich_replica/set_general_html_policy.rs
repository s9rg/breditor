//! Local host General HTML allowlist (V6 slice 17); never an engine operation, wire permission
//! or history entry.
//!
//! Like the local core's session policy, it is empty by default (no General HTML) and gates
//! only this writer: every local adoption is refused whole when it adds an HTML block name,
//! attribute list or inline stack the allowlist refuses that the document did not already
//! hold. Incoming peer updates are admitted through `adopt_incoming`, unchanged: the policy is
//! a host input of this owner, not room authority.

use std::sync::Arc;

use breditor_core::rich_content::{RichGeneralHtmlError, RichGeneralHtmlPolicy};
use serde_json::Value;

use super::{RichReplica, SharedObservation};
use crate::Error;

impl RichReplica {
    /// The live host General HTML allowlist (empty by default).
    #[must_use]
    pub fn general_html_policy(&self) -> &RichGeneralHtmlPolicy {
        &self.general_html
    }

    /// Replace the host allowlist without content, UI or history changes; returns whether it
    /// changed. Checkpoints never retain the policy; hosts must reapply it.
    /// # Errors
    /// Rejects stale/foreign observations, a non-V6 owner and staging failure atomically.
    pub fn set_general_html_policy_guarded(
        &mut self,
        observation: &SharedObservation,
        policy: RichGeneralHtmlPolicy,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        if self.rich_language_version() != 6 {
            return Err(Error::Contract("General HTML needs a shared V6 owner"));
        }
        if *self.general_html == policy {
            return Ok(false);
        }
        let mut candidate = self.staged()?;
        candidate.general_html = Arc::new(policy);
        self.adopt(candidate)?;
        Ok(true)
    }

    /// JSON form of [`Self::set_general_html_policy_guarded`]: `null` (empty) or
    /// `{"elements":[...],"attributes":[...]}` within the sealed sets.
    /// # Errors
    /// Rejects malformed input or names outside the sealed sets before staging.
    pub fn set_general_html_policy_json_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
    ) -> Result<bool, Error> {
        if input.len() > 64 * 1024 {
            return Err(Error::Limit("General HTML policy JSON bytes"));
        }
        let value: Value = serde_json::from_str(input).map_err(|_| Error::Json)?;
        let policy = match value {
            Value::Null => RichGeneralHtmlPolicy::default(),
            Value::Object(map) => {
                if map.keys().any(|key| key != "elements" && key != "attributes") {
                    return Err(Error::Json);
                }
                let names = |key: &str| -> Result<Vec<String>, Error> {
                    match map.get(key) {
                        Some(Value::Array(items)) => items
                            .iter()
                            .map(|item| item.as_str().map(str::to_owned).ok_or(Error::Json))
                            .collect(),
                        _ => Err(Error::Json),
                    }
                };
                RichGeneralHtmlPolicy::try_new(names("elements")?, names("attributes")?)
                    .map_err(|_: RichGeneralHtmlError| Error::Contract("General HTML policy"))?
            }
            _ => return Err(Error::Json),
        };
        self.set_general_html_policy_guarded(observation, policy)
    }

    /// The live allowlist as `{"elements":[...],"attributes":[...]}` JSON.
    #[must_use]
    pub fn general_html_policy_json(&self) -> String {
        serde_json::json!({
            "elements": self.general_html.elements().collect::<Vec<_>>(),
            "attributes": self.general_html.attributes().collect::<Vec<_>>(),
        })
        .to_string()
    }

    /// Refuse a local V6 candidate that adds General HTML the host allowlist refuses, in its
    /// document or its pending typing formats.
    pub(super) fn require_general_html(&self, candidate: &mut Self) -> Result<(), Error> {
        if self.rich_language_version() != 6 {
            return Ok(());
        }
        candidate.refresh_document()?;
        if !self.general_html.admits_change(&self.document, &candidate.document) {
            return Err(Error::GeneralHtmlPolicy);
        }
        if let Some(pending) = &candidate.journal.ui.pending
            && candidate.journal.ui.pending != self.journal.ui.pending
            && pending.iter().any(|format| !self.pending_admitted(format))
        {
            return Err(Error::GeneralHtmlPolicy);
        }
        Ok(())
    }

    fn pending_admitted(&self, format: &Value) -> bool {
        if format.get("type").and_then(Value::as_str)
            != Some(breditor_core::rich_content::RICH_HTML_INLINE_FORMAT)
        {
            return true;
        }
        format
            .pointer(&format!(
                "/properties/{}",
                breditor_core::rich_content::RICH_HTML_STACK_PROPERTY
            ))
            .and_then(Value::as_str)
            .is_some_and(|stack| self.general_html.admits_stack(stack))
    }
}
