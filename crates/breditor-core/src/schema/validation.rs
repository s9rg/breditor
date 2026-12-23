use std::{
    collections::{BTreeMap, btree_map::Entry},
    error::Error,
    fmt,
    sync::Arc,
};

use crate::{
    document::{
        DocumentSummary, Format, NodeRef, PropertyInteger, PropertyMap, PropertyValue,
        PropertyValueInner, PropertyValueKind,
    },
    extension::{
        InlineFormatPropertyContractV1, InlineFormatPropertySpecV1, InlineFormatPropertyTypeV1,
        PropertyPresenceV1,
    },
    identity::{EntityId, QualifiedName},
    position::{MAX_PATH_DEPTH, NodePath, NodePathCursor},
    schema::{
        CompiledSchema, DocumentLimits, child_count_fits_point_protocol,
        point_protocol_child_count_maximum,
    },
};

use super::{
    child_grammar::{ChildConstraint, ChildKind, ChildSequence},
    compiler::ElementDefinition,
};

#[path = "element_property_validation.rs"]
#[cfg(feature = "experimental-structural-properties")]
mod element_properties;
#[path = "rich_content_validation.rs"]
#[cfg(feature = "experimental-rich-content")]
mod rich_content;
#[path = "rich_mention_validation.rs"]
#[cfg(feature = "experimental-rich-content")]
mod rich_mention;

/// Maximum issues retained by one validation report, including truncation metadata.
pub const MAX_VALIDATION_REPORT_ISSUES: usize = 1_024;
const MAX_DETAILED_VALIDATION_ISSUES: usize = MAX_VALIDATION_REPORT_ISSUES - 1;

/// Stable machine-readable reason for document rejection.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub enum ValidationCode {
    /// An element type is not a valid qualified name.
    InvalidElementName,
    /// A format type is not a valid qualified name.
    InvalidFormatName,
    /// A property name is not a valid qualified name.
    InvalidPropertyName,
    /// A nested property-object key violates its ASCII grammar.
    InvalidPropertyObjectKey,
    /// A semantic entity identity is malformed.
    InvalidEntityId,
    /// The schema does not register an element kind.
    UnknownElement,
    /// The schema does not register a format kind.
    UnknownFormat,
    /// The root is not the schema's required document element.
    InvalidRoot,
    /// An element's child sequence violates its schema rule.
    InvalidChild,
    /// A required child is absent.
    MissingRequiredChild,
    /// A text leaf is empty.
    EmptyText,
    /// Equal-format adjacent text is not canonical.
    AdjacentEqualText,
    /// Format records are not in canonical ascending kind order.
    NonCanonicalFormatOrder,
    /// A format kind occurs more than once on one text leaf.
    DuplicateFormat,
    /// The current schema item does not allow supplied properties.
    PropertiesNotAllowed,
    /// An element property is absent from its closed contract.
    UnknownElementProperty,
    /// The required element property is absent; no default is inferred.
    MissingRequiredElementProperty,
    /// An element property uses the wrong value variant.
    ElementPropertyTypeMismatch,
    /// An element integer property falls outside its inclusive range.
    ElementPropertyIntegerOutOfRange,
    /// The final child ordinal exceeds the element's declared integer ceiling.
    #[cfg(feature = "experimental-structural-properties")]
    ElementChildOrdinalOutOfRange,
    /// A property-bearing format contains a property absent from its contract.
    UnknownFormatProperty,
    /// A required property-bearing format property is absent.
    MissingRequiredFormatProperty,
    /// A format property uses a value variant different from its contract.
    FormatPropertyTypeMismatch,
    /// A string format property falls outside its declared UTF-8 byte range.
    FormatPropertyStringBytesOutOfRange,
    /// An integer format property falls outside its declared inclusive range.
    FormatPropertyIntegerOutOfRange,
    /// The current schema item forbids a semantic entity ID.
    EntityIdForbidden,
    /// A semantic entity ID occurs on more than one element.
    DuplicateEntityId,
    /// Rich-content metadata violates the sealed typed semantic contract.
    #[cfg(feature = "experimental-rich-content")]
    RichContentContract,
    /// A stable block, table or image ID is reused within its typed domain.
    #[cfg(feature = "experimental-rich-content")]
    DuplicateContentId,
    /// A table occurs anywhere beneath another table, even through a list.
    #[cfg(feature = "experimental-rich-content")]
    NestedTable,
    /// A configured resource limit was exceeded.
    LimitExceeded,
}

impl ValidationCode {
    /// Returns the stable diagnostic code used across language boundaries.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::InvalidElementName => "document.invalid_element_name",
            Self::InvalidFormatName => "document.invalid_format_name",
            Self::InvalidPropertyName => "document.invalid_property_name",
            Self::InvalidPropertyObjectKey => "document.invalid_property_object_key",
            Self::InvalidEntityId => "document.invalid_entity_id",
            Self::UnknownElement => "document.unknown_element",
            Self::UnknownFormat => "document.unknown_format",
            Self::InvalidRoot => "document.invalid_root",
            Self::InvalidChild => "document.invalid_child",
            Self::MissingRequiredChild => "document.missing_required_child",
            Self::EmptyText => "document.empty_text",
            Self::AdjacentEqualText => "document.adjacent_equal_text",
            Self::NonCanonicalFormatOrder => "document.noncanonical_format_order",
            Self::DuplicateFormat => "document.duplicate_format",
            Self::PropertiesNotAllowed => "document.properties_not_allowed",
            Self::UnknownElementProperty => "document.unknown_element_property",
            Self::MissingRequiredElementProperty => "document.missing_required_element_property",
            Self::ElementPropertyTypeMismatch => "document.element_property_type_mismatch",
            Self::ElementPropertyIntegerOutOfRange => {
                "document.element_property_integer_out_of_range"
            }
            #[cfg(feature = "experimental-structural-properties")]
            Self::ElementChildOrdinalOutOfRange => "document.element_child_ordinal_out_of_range",
            Self::UnknownFormatProperty => "document.unknown_format_property",
            Self::MissingRequiredFormatProperty => "document.missing_required_format_property",
            Self::FormatPropertyTypeMismatch => "document.format_property_type_mismatch",
            Self::FormatPropertyStringBytesOutOfRange => {
                "document.format_property_string_bytes_out_of_range"
            }
            Self::FormatPropertyIntegerOutOfRange => {
                "document.format_property_integer_out_of_range"
            }
            Self::EntityIdForbidden => "document.entity_id_forbidden",
            Self::DuplicateEntityId => "document.duplicate_entity_id",
            #[cfg(feature = "experimental-rich-content")]
            Self::RichContentContract => "document.rich_content_contract",
            #[cfg(feature = "experimental-rich-content")]
            Self::DuplicateContentId => "document.duplicate_content_id",
            #[cfg(feature = "experimental-rich-content")]
            Self::NestedTable => "document.nested_table",
            Self::LimitExceeded => "document.limit_exceeded",
        }
    }
}

/// A stable property-value path segment below one namespaced property.
#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum PropertyPathSegment {
    /// An array item.
    Index(usize),
    /// An object member.
    Key(Arc<str>),
}

/// Which inclusive integer bound a format property violated.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum IntegerRangeViolation {
    /// The value is smaller than the declared minimum.
    BelowMinimum,
    /// The value is greater than the declared maximum.
    AboveMaximum,
}

/// The machine-actionable subpart of a node associated with an issue.
#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum ValidationSubject {
    /// The node as a whole.
    Node,
    /// The element kind field.
    ElementKind,
    /// The optional semantic entity identity.
    EntityId,
    /// One child or child boundary.
    Child {
        /// Zero-based child index.
        index: usize,
    },
    /// The text payload.
    Text,
    /// One format record.
    Format {
        /// Zero-based format index.
        index: usize,
    },
    /// A property attached directly to an element.
    ElementProperty {
        /// Encoded qualified property name.
        name: Arc<str>,
        /// Path within the property value; empty means the property itself.
        value_path: Arc<[PropertyPathSegment]>,
    },
    /// A property attached to one text format.
    FormatProperty {
        /// Zero-based format index.
        format_index: usize,
        /// Encoded qualified property name.
        name: Arc<str>,
        /// Path within the property value; empty means the property itself.
        value_path: Arc<[PropertyPathSegment]>,
    },
    /// One configured resource limit.
    Limit {
        /// The exceeded limit.
        kind: LimitKind,
    },
}

/// A stable resource-limit category.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub enum LimitKind {
    /// Root-relative node/path depth.
    NodeDepth,
    /// Total element and text nodes.
    NodeCount,
    /// Children owned by one element.
    ChildCount,
    /// A child index that cannot fit the point protocol.
    ChildIndex,
    /// UTF-8 bytes in one text leaf.
    TextBytes,
    /// Combined UTF-8 text bytes.
    TotalTextBytes,
    /// UTF-16 units in one text leaf.
    TextUtf16Units,
    /// Formats on one text leaf.
    FormatCount,
    /// Properties on one element or format.
    PropertyCount,
    /// Nested property-value depth.
    PropertyDepth,
    /// Total property values.
    PropertyValueCount,
    /// UTF-8 bytes in one property string.
    PropertyStringBytes,
    /// Combined UTF-8 bytes across all property strings.
    TotalPropertyStringBytes,
    /// Detailed validation issues retained before report truncation.
    ValidationIssueCount,
}

impl LimitKind {
    /// Returns the stable diagnostic name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::NodeDepth => "node_depth",
            Self::NodeCount => "node_count",
            Self::ChildCount => "child_count",
            Self::ChildIndex => "child_index",
            Self::TextBytes => "text_bytes",
            Self::TotalTextBytes => "total_text_bytes",
            Self::TextUtf16Units => "text_utf16_units",
            Self::FormatCount => "format_count",
            Self::PropertyCount => "property_count",
            Self::PropertyDepth => "property_depth",
            Self::PropertyValueCount => "property_value_count",
            Self::PropertyStringBytes => "property_string_bytes",
            Self::TotalPropertyStringBytes => "total_property_string_bytes",
            Self::ValidationIssueCount => "validation_issue_count",
        }
    }
}

/// Stable structured data carried by a [`ValidationIssue`].
#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum ValidationDetail {
    /// Expected and actual variants for a typed element property.
    ElementPropertyType {
        /// Variant required by the compiled contract.
        expected: PropertyValueKind,
        /// Variant supplied by the document.
        actual: PropertyValueKind,
    },
    /// Inclusive element integer bounds, without retaining the rejected value.
    ElementPropertyIntegerRange {
        /// Inclusive lower bound.
        minimum: PropertyInteger,
        /// Inclusive upper bound.
        maximum: PropertyInteger,
        /// Bound crossed by the payload.
        violation: IntegerRangeViolation,
    },
    /// No additional machine data is needed.
    None,
    /// A rich table exceeds its supported row, column, base-cell or merge-record ceiling.
    RichTableLimit,
    /// Actual and configured resource sizes.
    Limit {
        /// The exceeded limit.
        kind: LimitKind,
        /// Measured size.
        actual: usize,
        /// Configured maximum.
        maximum: usize,
    },
    /// An aggregate resource measurement exceeded its fixed-width counter.
    CounterOverflow {
        /// The measurement that could not be represented.
        kind: LimitKind,
    },
    /// The first occurrence of a duplicated semantic entity identity.
    DuplicateEntityId {
        /// Path of the earlier element.
        first_path: NodePath,
    },
    /// Expected and actual variants for a typed format property.
    FormatPropertyType {
        /// Variant required by the compiled property contract.
        expected: PropertyValueKind,
        /// Variant supplied by the document.
        actual: PropertyValueKind,
    },
    /// Inclusive bounds and violation direction for an integer format property.
    FormatPropertyIntegerRange {
        /// Inclusive lower bound, if any.
        minimum: Option<PropertyInteger>,
        /// Inclusive upper bound, if any.
        maximum: Option<PropertyInteger>,
        /// Bound crossed by the payload without retaining the payload value.
        violation: IntegerRangeViolation,
    },
    /// Actual and inclusive UTF-8 byte bounds for a string format property.
    FormatPropertyStringByteRange {
        /// Rejected UTF-8 byte length.
        actual: usize,
        /// Inclusive lower byte bound.
        minimum: u32,
        /// Inclusive upper byte bound.
        maximum: u32,
    },
}

/// One deterministic schema or canonicality problem at a node path.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ValidationIssue {
    code: ValidationCode,
    path: NodePath,
    subject: ValidationSubject,
    detail: ValidationDetail,
    message: Arc<str>,
}

impl ValidationIssue {
    /// Returns the stable machine-readable code.
    #[must_use]
    pub const fn code(&self) -> ValidationCode {
        self.code
    }

    /// Returns the node path associated with the problem.
    #[must_use]
    pub const fn path(&self) -> &NodePath {
        &self.path
    }

    /// Returns the exact node subpart associated with the problem.
    #[must_use]
    pub const fn subject(&self) -> &ValidationSubject {
        &self.subject
    }

    /// Returns additional stable structured data.
    #[must_use]
    pub const fn detail(&self) -> &ValidationDetail {
        &self.detail
    }

    /// Returns a human-readable explanation.
    ///
    /// Engine behavior must branch on [`Self::code`], [`Self::subject`], and
    /// [`Self::detail`], never this text.
    #[must_use]
    pub fn message(&self) -> &str {
        &self.message
    }

    pub(crate) fn new(
        code: ValidationCode,
        path: NodePath,
        subject: ValidationSubject,
        detail: ValidationDetail,
        message: String,
    ) -> Self {
        Self { code, path, subject, detail, message: Arc::from(message) }
    }
}

/// A non-empty, deterministically ordered collection of validation problems.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ValidationReport(Arc<[ValidationIssue]>);

impl ValidationReport {
    /// Returns the number of reported problems.
    #[must_use]
    pub fn issue_count(&self) -> usize {
        self.0.len()
    }

    /// Iterates over problems in deterministic structural order.
    pub fn iter(&self) -> std::slice::Iter<'_, ValidationIssue> {
        self.0.iter()
    }

    /// Returns whether this report contains `code`.
    #[must_use]
    pub fn contains(&self, code: ValidationCode) -> bool {
        self.0.iter().any(|issue| issue.code == code)
    }

    pub(crate) fn from_issues(mut issues: Vec<ValidationIssue>) -> Self {
        debug_assert!(!issues.is_empty());
        issues.sort_by(|left, right| {
            left.path
                .cmp(&right.path)
                .then_with(|| left.subject.cmp(&right.subject))
                .then_with(|| left.code.cmp(&right.code))
                .then_with(|| left.detail.cmp(&right.detail))
        });
        Self(Arc::from(issues))
    }

    pub(crate) fn from_collected_issues(mut issues: Vec<ValidationIssue>, truncated: bool) -> Self {
        if truncated {
            issues.push(ValidationIssue::new(
                ValidationCode::LimitExceeded,
                NodePath::root(),
                ValidationSubject::Limit { kind: LimitKind::ValidationIssueCount },
                ValidationDetail::Limit {
                    kind: LimitKind::ValidationIssueCount,
                    actual: MAX_VALIDATION_REPORT_ISSUES,
                    maximum: MAX_DETAILED_VALIDATION_ISSUES,
                },
                format!(
                    "validation produced at least {MAX_VALIDATION_REPORT_ISSUES} issues; only the first {MAX_DETAILED_VALIDATION_ISSUES} detailed issues are retained"
                ),
            ));
        }
        Self::from_issues(issues)
    }
}

impl<'a> IntoIterator for &'a ValidationReport {
    type Item = &'a ValidationIssue;
    type IntoIter = std::slice::Iter<'a, ValidationIssue>;

    fn into_iter(self) -> Self::IntoIter {
        self.iter()
    }
}

impl fmt::Display for ValidationReport {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "document validation failed with {} issue(s)", self.issue_count())
    }
}

impl Error for ValidationReport {}

impl CompiledSchema {
    pub(crate) fn validate_root(
        &self,
        root: &NodeRef,
        limits: &DocumentLimits,
    ) -> Result<DocumentSummary, ValidationReport> {
        let mut state = ValidationState::new(self, limits);
        let mut root_path = NodePathCursor::default();
        state.visit_node(root, &mut root_path);
        state.validate_root_kind(root, &root_path);
        state.finish()
    }

    /// Validates one subtree exactly as the complete-tree proof visits it at
    /// `path` below `ancestors` (root first), and returns the subtree's own
    /// resource contribution. Document-wide identity maps hold only this
    /// subtree, so a caller must prove that its identities are unchanged.
    #[cfg(feature = "experimental-rich-content")]
    pub(crate) fn validate_detached_subtree(
        &self,
        limits: &DocumentLimits,
        ancestors: &[&crate::document::ElementNode],
        path: &NodePath,
        node: &NodeRef,
    ) -> Option<DocumentSummary> {
        let mut state = ValidationState::new(self, limits);
        for ancestor in ancestors {
            state.enter_rich_scope(ancestor);
        }
        let mut cursor = NodePathCursor::default();
        for &index in path.as_slice() {
            cursor.try_push(index).ok()?;
        }
        state.visit_node(node, &mut cursor);
        state.finish().ok()
    }

    /// Validates one complete inline-format instance against this compiled
    /// schema and the active host limits.
    ///
    /// This is the shared admission boundary used by document validation,
    /// pending typing state, action evaluation, and property-aware operations.
    /// It deliberately returns the same structured validation report as full
    /// document admission so those paths cannot drift on typed-property rules.
    pub(crate) fn validate_inline_format_instance(
        &self,
        limits: &DocumentLimits,
        format: &Format,
    ) -> Result<InlineFormatInstanceSummary, ValidationReport> {
        let mut state = ValidationState::new(self, limits);
        state.visit_inline_format(format, &NodePathCursor::default(), 0);
        state.finish_inline_format()
    }
}

/// Exact resource contribution of one admitted inline-format instance.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct InlineFormatInstanceSummary {
    property_value_count: u64,
    property_string_bytes: u64,
}

impl InlineFormatInstanceSummary {
    pub(crate) const fn property_value_count(self) -> u64 {
        self.property_value_count
    }

    pub(crate) const fn property_string_bytes(self) -> u64 {
        self.property_string_bytes
    }
}

struct ValidationState<'a> {
    schema: &'a CompiledSchema,
    limits: &'a DocumentLimits,
    issues: Vec<ValidationIssue>,
    issue_count: u64,
    report_truncated: bool,
    node_count: u64,
    max_node_depth: u32,
    total_text_bytes: u64,
    property_value_count: u64,
    property_string_bytes: u64,
    entity_ids: BTreeMap<EntityId, NodePath>,
    #[cfg(feature = "experimental-rich-content")]
    content_ids: BTreeMap<(&'static str, Arc<str>), NodePath>,
    #[cfg(feature = "experimental-rich-content")]
    pub(super) rich_table_depth: usize,
    #[cfg(feature = "experimental-rich-content")]
    pub(super) rich_details_depth: usize,
    #[cfg(feature = "experimental-rich-content")]
    pub(super) rich_slot_depth: usize,
    #[cfg(feature = "experimental-rich-content")]
    pub(super) rich_whiteboards: usize,
}

impl<'a> ValidationState<'a> {
    fn new(schema: &'a CompiledSchema, limits: &'a DocumentLimits) -> Self {
        Self {
            schema,
            limits,
            issues: Vec::new(),
            issue_count: 0,
            report_truncated: false,
            node_count: 0,
            max_node_depth: 0,
            total_text_bytes: 0,
            property_value_count: 0,
            property_string_bytes: 0,
            entity_ids: BTreeMap::new(),
            #[cfg(feature = "experimental-rich-content")]
            content_ids: BTreeMap::new(),
            #[cfg(feature = "experimental-rich-content")]
            rich_table_depth: 0,
            #[cfg(feature = "experimental-rich-content")]
            rich_details_depth: 0,
            #[cfg(feature = "experimental-rich-content")]
            rich_slot_depth: 0,
            #[cfg(feature = "experimental-rich-content")]
            rich_whiteboards: 0,
        }
    }

    fn finish(self) -> Result<DocumentSummary, ValidationReport> {
        if self.issue_count == 0 {
            Ok(DocumentSummary::from_validation(
                self.node_count,
                self.max_node_depth,
                self.total_text_bytes,
                self.property_value_count,
                self.property_string_bytes,
            ))
        } else {
            Err(ValidationReport::from_collected_issues(self.issues, self.report_truncated))
        }
    }

    fn finish_inline_format(self) -> Result<InlineFormatInstanceSummary, ValidationReport> {
        if self.issue_count == 0 {
            Ok(InlineFormatInstanceSummary {
                property_value_count: self.property_value_count,
                property_string_bytes: self.property_string_bytes,
            })
        } else {
            Err(ValidationReport::from_collected_issues(self.issues, self.report_truncated))
        }
    }

    fn issue(
        &mut self,
        code: ValidationCode,
        path: &NodePathCursor,
        subject: ValidationSubject,
        detail: ValidationDetail,
        message: String,
    ) {
        if self.report_truncated {
            return;
        }
        self.issue_count = self.issue_count.saturating_add(1);
        if self.issues.len() < MAX_DETAILED_VALIDATION_ISSUES {
            self.issues.push(ValidationIssue::new(code, path.snapshot(), subject, detail, message));
        } else {
            self.report_truncated = true;
        }
    }

    const fn report_is_saturated(&self) -> bool {
        self.report_truncated
    }

    fn limit_issue(
        &mut self,
        path: &NodePathCursor,
        kind: LimitKind,
        actual: usize,
        maximum: usize,
    ) {
        self.issue(
            ValidationCode::LimitExceeded,
            path,
            ValidationSubject::Limit { kind },
            ValidationDetail::Limit { kind, actual, maximum },
            format!("{} is {actual}; the configured maximum is {maximum}", kind.as_str()),
        );
    }

    fn counter_overflow_issue(&mut self, path: &NodePathCursor, kind: LimitKind) {
        self.issue(
            ValidationCode::LimitExceeded,
            path,
            ValidationSubject::Limit { kind },
            ValidationDetail::CounterOverflow { kind },
            format!("{} exceeds the core's fixed-width counter", kind.as_str()),
        );
    }

    fn validate_root_kind(&mut self, root: &NodeRef, path: &NodePathCursor) {
        let Some(element) = root.as_element() else {
            self.issue(
                ValidationCode::InvalidRoot,
                path,
                ValidationSubject::Node,
                ValidationDetail::None,
                format!("document root must be element `{}`", self.schema.root_kind()),
            );
            return;
        };
        if element.kind() != self.schema.root_kind() {
            self.issue(
                ValidationCode::InvalidRoot,
                path,
                ValidationSubject::ElementKind,
                ValidationDetail::None,
                format!(
                    "root element `{}` does not match required `{}`",
                    element.kind(),
                    self.schema.root_kind()
                ),
            );
        }
    }

    fn visit_node(&mut self, node: &NodeRef, path: &mut NodePathCursor) {
        if self.report_is_saturated() {
            return;
        }
        if path.len() > self.limits.max_node_depth {
            self.limit_issue(path, LimitKind::NodeDepth, path.len(), self.limits.max_node_depth);
            return;
        }
        let Some(node_count) = self.node_count.checked_add(1) else {
            self.counter_overflow_issue(path, LimitKind::NodeCount);
            return;
        };
        self.node_count = node_count;
        if self.node_count > usize_as_u64(self.limits.max_nodes) {
            self.limit_issue(
                path,
                LimitKind::NodeCount,
                u64_as_usize(self.node_count),
                self.limits.max_nodes,
            );
            return;
        }
        let Ok(node_depth) = u32::try_from(path.len()) else {
            self.counter_overflow_issue(path, LimitKind::NodeDepth);
            return;
        };
        self.max_node_depth = self.max_node_depth.max(node_depth);

        if let Some(element) = node.as_element() {
            self.visit_element(element, path);
        } else if let Some(text) = node.as_text() {
            self.visit_text(text, path);
        }
    }

    fn visit_element(&mut self, element: &crate::document::ElementNode, path: &mut NodePathCursor) {
        // Reuse only immutable schema rules within this visit, never a node's
        // validation result. Unknown kinds still undergo every remaining check.
        let definition = self.schema.element_definition(element.kind());
        if definition.is_none() {
            self.issue(
                ValidationCode::UnknownElement,
                path,
                ValidationSubject::ElementKind,
                ValidationDetail::None,
                format!(
                    "schema `{}` does not register element `{}`",
                    self.schema.id(),
                    element.kind()
                ),
            );
        }
        self.visit_entity_id(
            element,
            path,
            definition.is_some_and(ElementDefinition::allows_entity_id),
        );
        if self.report_is_saturated() {
            return;
        }
        self.visit_properties(element.properties(), path, None);
        if self.report_is_saturated() {
            return;
        }
        #[cfg(feature = "experimental-structural-properties")]
        self.validate_element_property_contract(
            element,
            path,
            definition.and_then(ElementDefinition::property_contract),
        );
        if !element.properties().is_empty()
            && !definition.is_some_and(ElementDefinition::allows_properties)
        {
            self.issue(
                ValidationCode::PropertiesNotAllowed,
                path,
                ValidationSubject::Node,
                ValidationDetail::None,
                format!("base-schema element `{}` does not allow properties", element.kind()),
            );
        }

        let children = element.children();
        if children.len() > self.limits.max_children_per_element {
            self.limit_issue(
                path,
                LimitKind::ChildCount,
                children.len(),
                self.limits.max_children_per_element,
            );
        }
        if !child_count_fits_point_protocol(children.len()) {
            self.limit_issue(
                path,
                LimitKind::ChildIndex,
                children.len(),
                point_protocol_child_count_maximum(),
            );
        }
        self.validate_child_shape(element, path, definition.map(ElementDefinition::children));
        #[cfg(feature = "experimental-rich-content")]
        if self.schema.is_rich_content_profile() && definition.is_some() {
            self.validate_rich_content(element, path);
            self.validate_rich_mention_text(element, path);
        }
        if self.report_is_saturated() {
            return;
        }
        self.validate_adjacent_text(element, path);

        let child_limit = children.len().min(self.limits.max_children_per_element);
        #[cfg(feature = "experimental-rich-content")]
        let rich_scope = self.enter_rich_scope(element);
        for (index, child) in children.iter().take(child_limit).enumerate() {
            if self.report_is_saturated() {
                break;
            }
            let Ok(index_u32) = u32::try_from(index) else {
                let maximum = usize::try_from(u32::MAX).unwrap_or(usize::MAX);
                self.limit_issue(path, LimitKind::ChildIndex, index, maximum);
                break;
            };
            let Ok(()) = path.try_push(index_u32) else {
                self.limit_issue(path, LimitKind::NodeDepth, path.len() + 1, MAX_PATH_DEPTH);
                break;
            };
            // Every return from the recursive visit (including resource/report
            // cutoffs) restores this cursor before visiting the next sibling.
            self.visit_node(child, path);
            path.pop();
        }
        #[cfg(feature = "experimental-rich-content")]
        self.leave_rich_scope(rich_scope);
    }

    fn visit_entity_id(
        &mut self,
        element: &crate::document::ElementNode,
        path: &NodePathCursor,
        allows_entity_id: bool,
    ) {
        let Some(identity) = element.entity_id() else {
            return;
        };
        if self.schema.global_constraints().requires_globally_unique_entity_ids() {
            match self.entity_ids.entry(identity.clone()) {
                Entry::Vacant(entry) => {
                    entry.insert(path.snapshot());
                }
                Entry::Occupied(entry) => {
                    let first_path = entry.get().clone();
                    self.issue(
                        ValidationCode::DuplicateEntityId,
                        path,
                        ValidationSubject::EntityId,
                        ValidationDetail::DuplicateEntityId { first_path: first_path.clone() },
                        format!("entity ID `{identity}` is already used at {first_path:?}"),
                    );
                }
            }
        }
        if !allows_entity_id {
            self.issue(
                ValidationCode::EntityIdForbidden,
                path,
                ValidationSubject::EntityId,
                ValidationDetail::None,
                format!("base-schema element `{}` does not allow an entity ID", element.kind()),
            );
        }
    }

    fn validate_child_shape(
        &mut self,
        element: &crate::document::ElementNode,
        path: &NodePathCursor,
        constraint: Option<&ChildConstraint>,
    ) {
        let Some(constraint) = constraint else { return };
        let Some((kind, group)) = constraint.single() else {
            self.validate_grouped_child_shape(element, path, constraint);
            return;
        };
        let child_count = u32::try_from(element.children().len()).unwrap_or(u32::MAX);
        if child_count < group.minimum {
            let message = if element.kind() == self.schema.root_kind()
                && group.minimum == 1
                && matches!(kind, ChildKind::Element(kind) if kind == self.schema.paragraph_kind())
            {
                "a document must contain at least one paragraph".to_owned()
            } else {
                format!("element `{}` requires at least {} children", element.kind(), group.minimum)
            };
            self.issue(
                ValidationCode::MissingRequiredChild,
                path,
                ValidationSubject::Node,
                ValidationDetail::None,
                message,
            );
        }

        for (index, child) in
            element.children().iter().take(self.limits.max_children_per_element).enumerate()
        {
            if self.report_is_saturated() {
                break;
            }
            let within_maximum = group
                .maximum
                .is_none_or(|maximum| u32::try_from(index).is_ok_and(|index| index < maximum));
            let valid_kind = match kind {
                ChildKind::Text => child.as_text().is_some(),
                ChildKind::Element(required) => {
                    child.as_element().is_some_and(|child_element| child_element.kind() == required)
                }
            };
            if within_maximum && valid_kind {
                continue;
            }
            let message = if element.kind() == self.schema.root_kind()
                && matches!(kind, ChildKind::Element(kind) if kind == self.schema.paragraph_kind())
            {
                format!("document child {index} must be `{}`", self.schema.paragraph_kind())
            } else if element.kind() == self.schema.paragraph_kind()
                && matches!(kind, ChildKind::Text)
            {
                format!("paragraph child {index} must be text")
            } else if !within_maximum {
                format!("element `{}` has too many children", element.kind())
            } else {
                match kind {
                    ChildKind::Text => {
                        format!("element `{}` child {index} must be text", element.kind())
                    }
                    ChildKind::Element(required) => {
                        format!("element `{}` child {index} must be `{required}`", element.kind())
                    }
                }
            };
            self.issue(
                ValidationCode::InvalidChild,
                path,
                ValidationSubject::Child { index },
                ValidationDetail::None,
                message,
            );
        }
    }

    fn validate_grouped_child_shape(
        &mut self,
        element: &crate::document::ElementNode,
        path: &NodePathCursor,
        constraint: &ChildConstraint,
    ) {
        let mut sequence = ChildSequence::new(constraint);
        for (index, child) in
            element.children().iter().take(self.limits.max_children_per_element).enumerate()
        {
            if self.report_is_saturated() {
                return;
            }
            if !sequence.observe(child) {
                self.issue(
                    ValidationCode::InvalidChild,
                    path,
                    ValidationSubject::Child { index },
                    ValidationDetail::None,
                    format!(
                        "element `{}` child {index} violates its ordered child groups",
                        element.kind()
                    ),
                );
            }
        }
        // An unvisited suffix has already failed the child resource limit;
        // do not invent missing-child diagnostics from truncated input.
        if element.children().len() <= self.limits.max_children_per_element
            && sequence.missing_required()
        {
            self.issue(
                ValidationCode::MissingRequiredChild,
                path,
                ValidationSubject::Node,
                ValidationDetail::None,
                format!("element `{}` is missing a required child group", element.kind()),
            );
        }
    }

    fn validate_adjacent_text(
        &mut self,
        element: &crate::document::ElementNode,
        path: &NodePathCursor,
    ) {
        if !self.schema.global_constraints().requires_merged_adjacent_equal_text() {
            return;
        }
        let mut children = element.children().iter().take(self.limits.max_children_per_element);
        let Some(mut left) = children.next() else {
            return;
        };
        for (right_index, right) in children.enumerate() {
            if self.report_is_saturated() {
                break;
            }
            if let (Some(left_text), Some(right_text)) = (left.as_text(), right.as_text())
                && left_text.formats() == right_text.formats()
            {
                let left_index = right_index;
                self.issue(
                    ValidationCode::AdjacentEqualText,
                    path,
                    ValidationSubject::Child { index: left_index },
                    ValidationDetail::None,
                    format!(
                        "text children {left_index} and {} have equal formats and must be merged",
                        left_index + 1
                    ),
                );
            }
            left = right;
        }
    }

    fn visit_text(&mut self, text: &crate::document::TextNode, path: &NodePathCursor) {
        if text.text().is_empty() && self.schema.global_constraints().requires_non_empty_text() {
            self.issue(
                ValidationCode::EmptyText,
                path,
                ValidationSubject::Text,
                ValidationDetail::None,
                "text leaves cannot be empty".to_owned(),
            );
        }
        if text.text().len() > self.limits.max_text_bytes {
            self.limit_issue(
                path,
                LimitKind::TextBytes,
                text.text().len(),
                self.limits.max_text_bytes,
            );
        }
        let Some(total_text_bytes) =
            self.total_text_bytes.checked_add(usize_as_u64(text.text().len()))
        else {
            self.counter_overflow_issue(path, LimitKind::TotalTextBytes);
            return;
        };
        self.total_text_bytes = total_text_bytes;
        if self.total_text_bytes > usize_as_u64(self.limits.max_total_text_bytes) {
            self.limit_issue(
                path,
                LimitKind::TotalTextBytes,
                u64_as_usize(self.total_text_bytes),
                self.limits.max_total_text_bytes,
            );
        }
        if text.formats().len() > self.limits.max_formats_per_text {
            self.limit_issue(
                path,
                LimitKind::FormatCount,
                text.formats().len(),
                self.limits.max_formats_per_text,
            );
        }

        let mut previous: Option<&QualifiedName> = None;
        for (index, format) in
            text.formats().iter().take(self.limits.max_formats_per_text).enumerate()
        {
            if self.report_is_saturated() {
                break;
            }
            if let Some(previous_kind) = previous {
                if previous_kind == format.kind()
                    && self.schema.global_constraints().requires_unique_format_kinds()
                {
                    self.issue(
                        ValidationCode::DuplicateFormat,
                        path,
                        ValidationSubject::Format { index },
                        ValidationDetail::None,
                        format!("format `{}` occurs more than once", format.kind()),
                    );
                } else if previous_kind > format.kind()
                    && self.schema.global_constraints().requires_canonical_format_order()
                {
                    self.issue(
                        ValidationCode::NonCanonicalFormatOrder,
                        path,
                        ValidationSubject::Format { index },
                        ValidationDetail::None,
                        format!("format `{}` is not in ascending order", format.kind()),
                    );
                }
            }
            previous = Some(format.kind());
            self.visit_inline_format(format, path, index);
        }
    }

    fn visit_inline_format(&mut self, format: &Format, path: &NodePathCursor, index: usize) {
        if !self.schema.allows_text_format(format.kind()) {
            self.issue(
                ValidationCode::UnknownFormat,
                path,
                ValidationSubject::Format { index },
                ValidationDetail::None,
                format!(
                    "schema `{}` does not register format `{}`",
                    self.schema.id(),
                    format.kind()
                ),
            );
        }
        self.visit_properties(format.properties(), path, Some(index));
        #[cfg(feature = "experimental-rich-content")]
        self.validate_rich_text_language(format, path, index);
        #[cfg(feature = "experimental-rich-content")]
        self.validate_rich_mention(format, path, index);
        #[cfg(feature = "experimental-rich-content")]
        self.validate_rich_html_comment_anchor(format, path, index);
        #[cfg(feature = "experimental-rich-content")]
        self.validate_rich_note_reference(format, path, index);
        #[cfg(feature = "experimental-rich-content")]
        self.validate_rich_merge_field(format, path, index);
        #[cfg(feature = "experimental-rich-content")]
        self.validate_rich_html_inline(format, path, index);
        #[cfg(feature = "experimental-rich-content")]
        self.validate_rich_internal_link(format, path, index);
        #[cfg(feature = "experimental-rich-content")]
        self.validate_rich_editable_range(format, path, index);
        #[cfg(feature = "experimental-rich-content")]
        self.validate_rich_bookmark_anchor(format, path, index);
        #[cfg(feature = "experimental-rich-content")]
        self.validate_safe_inline_link_href(format, path, index);
        let property_contract = self.schema.format_property_contract(format.kind());
        if let Some(contract) = property_contract {
            self.validate_format_property_contract(contract, format.properties(), path, index);
        } else if !format.properties().is_empty() {
            self.issue(
                ValidationCode::PropertiesNotAllowed,
                path,
                ValidationSubject::Format { index },
                ValidationDetail::None,
                format!("base-schema format `{}` does not allow properties", format.kind()),
            );
        }
    }

    fn validate_format_property_contract(
        &mut self,
        contract: &InlineFormatPropertyContractV1,
        properties: &PropertyMap,
        path: &NodePathCursor,
        format_index: usize,
    ) {
        for property in contract.properties() {
            if self.report_is_saturated() {
                return;
            }
            if property.presence() == PropertyPresenceV1::Required
                && properties.get(property.name()).is_none()
            {
                self.format_property_issue(
                    ValidationCode::MissingRequiredFormatProperty,
                    path,
                    format_index,
                    property.name(),
                    ValidationDetail::None,
                    format!(
                        "format `{}` requires property `{}`",
                        contract.format_kind(),
                        property.name()
                    ),
                );
            }
        }

        for (name, value) in properties.iter().take(self.limits.max_properties_per_owner) {
            if self.report_is_saturated() {
                return;
            }
            let Some(property) = contract.property(name) else {
                self.format_property_issue(
                    ValidationCode::UnknownFormatProperty,
                    path,
                    format_index,
                    name,
                    ValidationDetail::None,
                    format!(
                        "format `{}` does not declare property `{name}`",
                        contract.format_kind()
                    ),
                );
                continue;
            };
            self.validate_format_property_value(contract, property, value, path, format_index);
        }
    }

    fn validate_format_property_value(
        &mut self,
        contract: &InlineFormatPropertyContractV1,
        property: &InlineFormatPropertySpecV1,
        value: &PropertyValue,
        path: &NodePathCursor,
        format_index: usize,
    ) {
        match property.value_type() {
            InlineFormatPropertyTypeV1::Boolean if value.as_boolean().is_some() => {}
            InlineFormatPropertyTypeV1::Integer(bounds) => {
                let Some(integer) = value.as_integer() else {
                    self.format_property_type_issue(
                        contract,
                        property,
                        value.kind(),
                        path,
                        format_index,
                        PropertyValueKind::Integer,
                    );
                    return;
                };
                let violation = if bounds.minimum().is_some_and(|minimum| integer < minimum) {
                    Some(IntegerRangeViolation::BelowMinimum)
                } else if bounds.maximum().is_some_and(|maximum| integer > maximum) {
                    Some(IntegerRangeViolation::AboveMaximum)
                } else {
                    None
                };
                if let Some(violation) = violation {
                    self.format_property_issue(
                        ValidationCode::FormatPropertyIntegerOutOfRange,
                        path,
                        format_index,
                        property.name(),
                        ValidationDetail::FormatPropertyIntegerRange {
                            minimum: bounds.minimum(),
                            maximum: bounds.maximum(),
                            violation,
                        },
                        format!(
                            "format `{}` property `{}` integer is outside its declared range",
                            contract.format_kind(),
                            property.name()
                        ),
                    );
                }
            }
            InlineFormatPropertyTypeV1::String(bounds) => {
                let Some(string) = value.as_string() else {
                    self.format_property_type_issue(
                        contract,
                        property,
                        value.kind(),
                        path,
                        format_index,
                        PropertyValueKind::String,
                    );
                    return;
                };
                let length = u32::try_from(string.len()).unwrap_or(u32::MAX);
                if length < bounds.minimum_utf8_bytes() || length > bounds.maximum_utf8_bytes() {
                    self.format_property_issue(
                        ValidationCode::FormatPropertyStringBytesOutOfRange,
                        path,
                        format_index,
                        property.name(),
                        ValidationDetail::FormatPropertyStringByteRange {
                            actual: string.len(),
                            minimum: bounds.minimum_utf8_bytes(),
                            maximum: bounds.maximum_utf8_bytes(),
                        },
                        format!(
                            "format `{}` property `{}` is {length} UTF-8 bytes, outside its declared range",
                            contract.format_kind(),
                            property.name()
                        ),
                    );
                }
            }
            InlineFormatPropertyTypeV1::Boolean => self.format_property_type_issue(
                contract,
                property,
                value.kind(),
                path,
                format_index,
                PropertyValueKind::Boolean,
            ),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn format_property_type_issue(
        &mut self,
        contract: &InlineFormatPropertyContractV1,
        property: &InlineFormatPropertySpecV1,
        actual: PropertyValueKind,
        path: &NodePathCursor,
        format_index: usize,
        expected: PropertyValueKind,
    ) {
        self.format_property_issue(
            ValidationCode::FormatPropertyTypeMismatch,
            path,
            format_index,
            property.name(),
            ValidationDetail::FormatPropertyType { expected, actual },
            format!(
                "format `{}` property `{}` requires {expected:?}, found {actual:?}",
                contract.format_kind(),
                property.name()
            ),
        );
    }

    fn format_property_issue(
        &mut self,
        code: ValidationCode,
        path: &NodePathCursor,
        format_index: usize,
        name: &QualifiedName,
        detail: ValidationDetail,
        message: String,
    ) {
        self.issue(
            code,
            path,
            ValidationSubject::FormatProperty {
                format_index,
                name: Arc::from(name.as_str()),
                value_path: Arc::from([]),
            },
            detail,
            message,
        );
    }

    fn visit_properties(
        &mut self,
        properties: &PropertyMap,
        path: &NodePathCursor,
        format_index: Option<usize>,
    ) {
        if properties.len() > self.limits.max_properties_per_owner {
            self.limit_issue(
                path,
                LimitKind::PropertyCount,
                properties.len(),
                self.limits.max_properties_per_owner,
            );
        }
        for (name, value) in properties.iter().take(self.limits.max_properties_per_owner) {
            if self.report_is_saturated() {
                break;
            }
            let mut value_path = Vec::new();
            self.visit_property_value(value, path, format_index, name, &mut value_path);
        }
    }

    fn visit_property_value(
        &mut self,
        value: &PropertyValue,
        node_path: &NodePathCursor,
        format_index: Option<usize>,
        name: &QualifiedName,
        value_path: &mut Vec<PropertyPathSegment>,
    ) {
        let Some(property_value_count) = self.property_value_count.checked_add(1) else {
            self.counter_overflow_issue(node_path, LimitKind::PropertyValueCount);
            return;
        };
        self.property_value_count = property_value_count;
        if self.property_value_count > usize_as_u64(self.limits.max_property_values) {
            self.property_limit_issue(
                node_path,
                format_index,
                name,
                value_path,
                LimitKind::PropertyValueCount,
                u64_as_usize(self.property_value_count),
                self.limits.max_property_values,
            );
            return;
        }
        if value_path.len() > self.limits.max_property_depth {
            self.property_limit_issue(
                node_path,
                format_index,
                name,
                value_path,
                LimitKind::PropertyDepth,
                value_path.len(),
                self.limits.max_property_depth,
            );
            return;
        }

        match value.inner() {
            PropertyValueInner::Array(values) => {
                for (index, value) in values.iter().enumerate() {
                    if self.report_is_saturated() {
                        break;
                    }
                    value_path.push(PropertyPathSegment::Index(index));
                    self.visit_property_value(value, node_path, format_index, name, value_path);
                    value_path.pop();
                }
            }
            PropertyValueInner::Object(values) => {
                for (key, value) in values {
                    if self.report_is_saturated() {
                        break;
                    }
                    value_path.push(PropertyPathSegment::Key(Arc::from(key)));
                    self.visit_property_value(value, node_path, format_index, name, value_path);
                    value_path.pop();
                }
            }
            PropertyValueInner::String(value) => {
                if value.len() > self.limits.max_property_string_bytes {
                    self.property_limit_issue(
                        node_path,
                        format_index,
                        name,
                        value_path,
                        LimitKind::PropertyStringBytes,
                        value.len(),
                        self.limits.max_property_string_bytes,
                    );
                }
                let Some(total) = self.property_string_bytes.checked_add(usize_as_u64(value.len()))
                else {
                    self.counter_overflow_issue(node_path, LimitKind::TotalPropertyStringBytes);
                    return;
                };
                self.property_string_bytes = total;
                if total > usize_as_u64(self.limits.max_total_property_string_bytes) {
                    self.property_limit_issue(
                        node_path,
                        format_index,
                        name,
                        value_path,
                        LimitKind::TotalPropertyStringBytes,
                        u64_as_usize(total),
                        self.limits.max_total_property_string_bytes,
                    );
                }
            }
            PropertyValueInner::Null
            | PropertyValueInner::Boolean(_)
            | PropertyValueInner::Integer(_) => {}
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn property_limit_issue(
        &mut self,
        node_path: &NodePathCursor,
        format_index: Option<usize>,
        name: &QualifiedName,
        value_path: &[PropertyPathSegment],
        kind: LimitKind,
        actual: usize,
        maximum: usize,
    ) {
        let name = Arc::from(name.as_str());
        let value_path = Arc::from(value_path);
        let subject = if let Some(format_index) = format_index {
            ValidationSubject::FormatProperty { format_index, name, value_path }
        } else {
            ValidationSubject::ElementProperty { name, value_path }
        };
        self.issue(
            ValidationCode::LimitExceeded,
            node_path,
            subject,
            ValidationDetail::Limit { kind, actual, maximum },
            format!("{} is {actual}; the configured maximum is {maximum}", kind.as_str()),
        );
    }
}

fn usize_as_u64(value: usize) -> u64 {
    u64::try_from(value).unwrap_or(u64::MAX)
}

fn u64_as_usize(value: u64) -> usize {
    usize::try_from(value).unwrap_or(usize::MAX)
}

#[cfg(test)]
#[path = "element_definition_validation_tests.rs"]
mod element_definition_tests;

#[cfg(test)]
mod tests {
    use super::{LimitKind, ValidationCode};

    #[test]
    fn typed_property_diagnostic_names_are_stable() {
        assert_eq!(
            ValidationCode::UnknownFormatProperty.as_str(),
            "document.unknown_format_property"
        );
        assert_eq!(
            ValidationCode::MissingRequiredFormatProperty.as_str(),
            "document.missing_required_format_property"
        );
        assert_eq!(
            ValidationCode::FormatPropertyTypeMismatch.as_str(),
            "document.format_property_type_mismatch"
        );
        assert_eq!(
            ValidationCode::FormatPropertyStringBytesOutOfRange.as_str(),
            "document.format_property_string_bytes_out_of_range"
        );
        assert_eq!(
            ValidationCode::FormatPropertyIntegerOutOfRange.as_str(),
            "document.format_property_integer_out_of_range"
        );
        assert_eq!(LimitKind::PropertyStringBytes.as_str(), "property_string_bytes");
        assert_eq!(LimitKind::TotalPropertyStringBytes.as_str(), "total_property_string_bytes");
        assert_eq!(LimitKind::ValidationIssueCount.as_str(), "validation_issue_count");
    }
}
