//! V6 slice 15: the host custom block registry on a shared owner. Like the restricted-editing
//! policy it is live host policy: never replicated, journaled or checkpointed, and it only gates
//! this owner's authoring commands. Replay and remote changes never consult it.
use super::{Command, RichReplica};
use crate::Error;
use breditor_core::rich_content::{RichCustomBlockError, RichCustomBlockRegistry};
use std::sync::Arc;

impl RichReplica {
    /// Install (`Some`) or clear (`None`) the custom block registry from its JSON record and
    /// return the resolved manifest JSON (`[]` when cleared). A refused record keeps the
    /// previous registry.
    ///
    /// # Errors
    /// A non-V6 owner, or a record outside the registry contract.
    pub fn set_custom_block_registry_json(&mut self, input: Option<&str>) -> Result<String, Error> {
        if self.rich_language_version() != 6 {
            return Err(Error::Contract("shared custom block requires model 16"));
        }
        let Some(input) = input else {
            self.custom_blocks = None;
            return Ok("[]".to_owned());
        };
        let registry = RichCustomBlockRegistry::try_from_json(input)
            .map_err(|_| Error::Contract("shared custom block registry"))?;
        let manifest = registry.manifest_json().to_string();
        self.custom_blocks = Some(Arc::new(registry));
        Ok(manifest)
    }

    /// Authoring commands that write a custom block value must satisfy the installed registry:
    /// the kind registered at the command's revision, attributes within its schema and the
    /// option overrides, and (for a replacement) the stored block registered at its revision.
    pub(super) fn require_custom_block_authoring(&self, commands: &[Command]) -> Result<(), Error> {
        let refused = |error: RichCustomBlockError| match error {
            RichCustomBlockError::Revision => Error::Contract("shared custom block revision"),
            RichCustomBlockError::Attributes => Error::Contract("shared custom block attributes"),
            _ => Error::Contract("shared custom block unregistered"),
        };
        for command in commands {
            match command {
                Command::InsertCustomBlock(value) => {
                    let registry = self
                        .custom_blocks
                        .as_deref()
                        .ok_or(refused(RichCustomBlockError::Unregistered))?;
                    let admitted = registry
                        .admit(&value.kind, &value.attributes, value.fallback.as_deref())
                        .map_err(refused)?;
                    if i64::from(admitted.revision()) != value.revision {
                        return Err(refused(RichCustomBlockError::Revision));
                    }
                }
                Command::SetCustomBlock(value) => {
                    let registry = self
                        .custom_blocks
                        .as_deref()
                        .ok_or(refused(RichCustomBlockError::Unregistered))?;
                    let stored = self
                        .document
                        .custom_block(&super::paragraphs::id(&value.block)?)
                        .map_err(|_| Error::Contract("shared custom block target"))?;
                    registry.editable(&stored).map_err(refused)?;
                    registry
                        .admit(stored.kind(), &value.attributes, value.fallback.as_deref())
                        .map_err(refused)?;
                }
                _ => {}
            }
        }
        Ok(())
    }
}
