//! Whiteboard object-selection presence: a separate, optional ephemeral sidecar packet.
//!
//! Original (`breditor/shared-rich-presence`) and document presence frames keep their exact
//! bytes and meaning. A writer that holds objects on a board publishes this packet *beside* its
//! ordinary frame, so a peer that predates it never parses it: it ignores the extra envelope
//! field instead of rejecting a changed frame. The packet carries no causal clocks. Objects the
//! receiver does not have yet are dropped and come back when the host re-resolves after the next
//! content change, exactly like an object that a later edit deleted disappears.
//!
//! Holding is presence, never a lock: resolution grants no authority, and editing commands never
//! consult it.
use super::super::{RichReplica, SharedObservation};
use crate::Error;
use breditor_core::{
    document::NodeRef,
    rich_content::{BlockId, RICH_WHITEBOARD_KIND},
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// Most objects one writer's board presence names. Captures keep the most recently selected
/// ones; a received packet's ids past this bound are dropped, never trusted.
pub const WHITEBOARD_PRESENCE_OBJECTS: usize = 256;
/// Packet byte budget: 256 ids of at most 32 bytes plus the fixed binding fits well inside it.
pub const WHITEBOARD_PRESENCE_BYTES: usize = 16 * 1024;
const FORMAT: &str = "breditor/shared-whiteboard-presence";
const OBJECT_ID: &str = "breditor/object-id";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Packet {
    format: String,
    format_version: u32,
    document: String,
    writer: String,
    model_version: u32,
    schema_fingerprint: String,
    block: String,
    objects: Vec<String>,
}

/// Read-only mapping of another writer's held board objects into the current document.
///
/// The host authenticates the writer and session, orders packets and expires presence; this
/// result grants no account, room, writer or editing authority.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum WhiteboardPresenceResolution {
    /// The board exists and holds at least one of the named objects.
    Resolved {
        /// Exact originating writer identity, not an authenticated account name.
        writer: String,
        /// Current board block identity.
        block: String,
        /// Held objects that exist on the board now, in the writer's order, without duplicates.
        objects: Vec<String>,
    },
    /// The board is gone, or none of the named objects exists on it now.
    Cleared {
        /// Originating writer.
        writer: String,
    },
}

/// Board-local identity grammar (`[a-z0-9][a-z0-9-]{0,31}`), checked before any lookup.
fn object_id_admitted(id: &str) -> bool {
    let bytes = id.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 32
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

impl RichReplica {
    /// Object identities of the visible board `block` in child order, or `None` if `block` is not
    /// a current whiteboard.
    fn whiteboard_object_ids(&self, block: &str) -> Option<Vec<String>> {
        let id = BlockId::try_new(block).ok()?;
        let path = self.document.block_path(&id)?;
        let node = self.document.document().node_at(path).ok()?.as_element()?;
        (node.kind().as_str() == RICH_WHITEBOARD_KIND).then(|| {
            node.children()
                .iter()
                .filter_map(NodeRef::as_element)
                .filter_map(|object| {
                    object
                        .properties()
                        .iter()
                        .find(|(name, _)| name.as_str() == OBJECT_ID)
                        .and_then(|(_, value)| value.as_string())
                        .map(str::to_owned)
                })
                .collect()
        })
    }

    /// Capture this writer's held objects on one board as a sidecar presence packet.
    ///
    /// Unknown and duplicate ids are dropped; past [`WHITEBOARD_PRESENCE_OBJECTS`] the most
    /// recently selected ones (the end of `objects`) are kept. Nothing is published, recorded in
    /// history or stored in the checkpoint.
    /// # Errors
    /// Rejects a stale or foreign observation, or a `block` that is not a current whiteboard.
    pub fn whiteboard_presence_frame_guarded(
        &self,
        observation: &SharedObservation,
        block: &str,
        objects: &[String],
    ) -> Result<String, Error> {
        self.check(observation)?;
        let present = self
            .whiteboard_object_ids(block)
            .ok_or(Error::Contract("whiteboard presence board"))?;
        let present: BTreeSet<&str> = present.iter().map(String::as_str).collect();
        let mut seen = BTreeSet::new();
        // Walk from the most recent end so a duplicate keeps its latest position.
        let mut held: Vec<String> = objects
            .iter()
            .rev()
            .filter(|id| present.contains(id.as_str()) && seen.insert(id.as_str()))
            .take(WHITEBOARD_PRESENCE_OBJECTS)
            .cloned()
            .collect();
        held.reverse();
        let json = serde_json::to_string(&Packet {
            format: FORMAT.into(),
            format_version: 1,
            document: self.document_id().into(),
            writer: self.writer().into(),
            model_version: self.model_version(),
            schema_fingerprint: self.codec.schema().fingerprint().to_string(),
            block: block.into(),
            objects: held,
        })?;
        if json.len() > WHITEBOARD_PRESENCE_BYTES {
            return Err(Error::Limit("shared whiteboard presence bytes"));
        }
        Ok(json)
    }

    /// Resolve another writer's board presence sidecar without changing document, UI or history.
    ///
    /// Malformed, unknown, deleted and duplicate object ids, and ids past
    /// [`WHITEBOARD_PRESENCE_OBJECTS`], are dropped.
    /// # Errors
    /// Rejects the wrong family, version, room, model or schema, a non-canonical writer, a
    /// malformed board identity and the byte budget.
    pub fn resolve_whiteboard_presence_frame(
        &self,
        input: &str,
    ) -> Result<WhiteboardPresenceResolution, Error> {
        if input.len() > WHITEBOARD_PRESENCE_BYTES {
            return Err(Error::Limit("shared whiteboard presence bytes"));
        }
        let packet: Packet = serde_json::from_str(input)?;
        if packet.format != FORMAT
            || packet.format_version != 1
            || packet.model_version != self.model_version()
            || packet.document != self.document_id()
            || packet.schema_fingerprint != self.codec.schema().fingerprint().to_string()
        {
            return Err(Error::Contract("shared whiteboard presence binding"));
        }
        super::super::session::writer_id(&packet.writer)?;
        BlockId::try_new(packet.block.as_str())
            .map_err(|_| Error::Contract("shared whiteboard presence board"))?;
        let Some(present) = self.whiteboard_object_ids(&packet.block) else {
            return Ok(WhiteboardPresenceResolution::Cleared { writer: packet.writer });
        };
        let present: BTreeSet<&str> = present.iter().map(String::as_str).collect();
        let mut seen = BTreeSet::new();
        let objects: Vec<String> = packet
            .objects
            .iter()
            .take(WHITEBOARD_PRESENCE_OBJECTS)
            .filter(|id| {
                object_id_admitted(id) && present.contains(id.as_str()) && seen.insert(id.as_str())
            })
            .cloned()
            .collect();
        Ok(if objects.is_empty() {
            WhiteboardPresenceResolution::Cleared { writer: packet.writer }
        } else {
            WhiteboardPresenceResolution::Resolved {
                writer: packet.writer,
                block: packet.block,
                objects,
            }
        })
    }
}
