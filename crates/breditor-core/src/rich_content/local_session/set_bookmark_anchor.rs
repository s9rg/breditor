//! V6 inline bookmark anchors over the native selection, through selection formatting.
use super::{RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot};
use crate::{
    document::{Format, PropertyMap, PropertyValue},
    identity::QualifiedName,
    rich_content::{
        RichBookmarkError, RichBookmarkIndex, RichBookmarkName, RichSelectionFormatChange,
        actions::RichActionError, bookmark,
    },
};
impl RichLocalSession {
    /// Mark (`Some`) or unmark (`None`) the current selection as the inline bookmark `name`.
    ///
    /// One native selection-format change of `breditor/bookmark-anchor`: a range sets or
    /// removes the anchor on every selected character in one history group, and a caret
    /// changes pending typing formats only. Marking more text with an existing anchor's
    /// name adds a stretch to that anchor; its first stretch stays the link target.
    /// # Errors
    /// A non-V6 context, a name that a block bookmark already carries
    /// ([`RichBookmarkError::Duplicate`]), stale or read-only owners and every
    /// resource/admission failure are atomic.
    pub fn set_bookmark_anchor(
        &mut self,
        snapshot: &RichLocalSnapshot,
        name: Option<&RichBookmarkName>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        if !self.context.schema().supports_rich_inline_bookmarks() {
            return Err(RichActionError::from(RichBookmarkError::Profile).into());
        }
        if let Some(name) = name
            && RichBookmarkIndex::scan(&self.state.document)
                .entry(name.as_str())
                .is_some_and(|entry| !entry.is_inline())
        {
            return Err(RichActionError::from(RichBookmarkError::Duplicate).into());
        }
        // A removal carries one complete admitted literal of the kind; its value is irrelevant.
        let literal = anchor(name.map_or("a", RichBookmarkName::as_str))
            .map_err(|_| RichActionError::from(RichBookmarkError::Value))?;
        let change = if name.is_some() {
            RichSelectionFormatChange::Set(literal)
        } else {
            RichSelectionFormatChange::Remove(literal)
        };
        self.change_selection_formats(snapshot, &[change])
    }
}

fn anchor(name: &str) -> Result<Format, crate::document::PropertyMapError> {
    Ok(Format::new(
        QualifiedName::from_known_static(bookmark::RICH_BOOKMARK_ANCHOR_FORMAT),
        PropertyMap::try_from_sorted(vec![(
            QualifiedName::from_known_static(bookmark::RICH_BOOKMARK_ANCHOR_NAME_PROPERTY),
            PropertyValue::from_string(name),
        )])?,
    ))
}
