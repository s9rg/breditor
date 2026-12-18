//! Rich V6 slice 10: replace the document's running page content (one guarded root rewrite).
//!
//! The root has no block identity, so the guard compares only the five page properties: other
//! edits in between never make Undo stale, and the root's children are never touched.
use super::{RichAction, RichActionError, RichEdit, guard::DocumentGuard};
use crate::{
    document::{NodeRef, PropertyValue},
    position::NodePath,
    rich_content::{
        RICH_PAGE_RUNNING_PROPERTIES, RichDocument, RichPageRunningContent, RichPageRunningError,
        ast_properties,
    },
    state::EditorContext,
};

type Values = [Option<PropertyValue>; 5];

/// One exact guarded running content change.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetPageRunningContent {
    guard: DocumentGuard,
    expected: Values,
    replacement: Values,
}

fn current(document: &RichDocument) -> Result<Values, RichActionError> {
    let root = document.document().root().as_element().ok_or(RichActionError::Rewrite)?;
    Ok(RICH_PAGE_RUNNING_PROPERTIES.map(|local| ast_properties::property(root, local).cloned()))
}

impl SetPageRunningContent {
    /// Replace the whole running content with `content`.
    /// # Errors
    /// A first-page header or footer without the first-page flag.
    pub fn capture(
        document: &RichDocument,
        content: &RichPageRunningContent,
    ) -> Result<Self, RichActionError> {
        content.check()?;
        Ok(Self {
            guard: DocumentGuard::capture(document),
            expected: current(document)?,
            replacement: content.property_values(),
        })
    }

    /// Publish the rewrite; an unchanged result is a guarded no-op.
    /// # Errors
    /// Rejects a non-V6 context, a changed running content and schema/resource policy failures.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        if !context.schema().supports_rich_page_running() {
            return Err(RichPageRunningError::Profile.into());
        }
        self.guard.check(context, document)?;
        if current(document)? != self.expected {
            return Err(RichActionError::StaleTarget);
        }
        if self.expected == self.replacement {
            return Ok(None);
        }
        let root = document.document().root();
        let changes = RICH_PAGE_RUNNING_PROPERTIES.into_iter().zip(self.replacement.clone());
        let replacement: NodeRef = super::rewrite_properties::with_properties(root, changes)?;
        let candidate = super::rewrite_properties::replace_node(
            context,
            document,
            &NodePath::root(),
            &replacement,
        )?;
        Ok(Some(RichEdit {
            before: document.clone(),
            document: candidate,
            inverse: RichAction::SetPageRunningContent(Self {
                guard: self.guard.clone(),
                expected: self.replacement.clone(),
                replacement: self.expected.clone(),
            }),
        }))
    }
}
