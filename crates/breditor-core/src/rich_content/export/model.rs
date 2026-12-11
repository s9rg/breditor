//! The existing node-record DTOs (`kind`/`type`/`properties`/`children`) read from Document JSON,
//! and the JavaScript value semantics the TypeScript exporters rely on.
use super::{Outcome, RichExportErrorCode, fail};
use serde_json::{Map, Value};

/// One inline format literal: equality is the TypeScript `JSON.stringify` comparison.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Literal {
    pub(crate) kind: String,
    pub(crate) properties: Map<String, Value>,
}

/// One text run with its ordered format literals.
#[derive(Clone, Debug)]
pub(crate) struct Run {
    pub(crate) text: String,
    pub(crate) formats: Vec<Literal>,
}

/// One element with its native properties and ordered children.
#[derive(Clone, Debug)]
pub(crate) struct Element {
    pub(crate) kind: String,
    pub(crate) properties: Map<String, Value>,
    pub(crate) children: Vec<Node>,
}

#[derive(Clone, Debug)]
pub(crate) enum Node {
    Text(Run),
    Element(Element),
}

impl Literal {
    pub(crate) fn property(&self, name: &str) -> Option<&Value> {
        self.properties.get(name)
    }
}

impl Run {
    pub(crate) fn literal(&self, kind: &str) -> Option<&Literal> {
        self.formats.iter().find(|format| format.kind == kind)
    }
    pub(crate) fn has(&self, kind: &str) -> bool {
        self.literal(kind).is_some()
    }
    pub(crate) fn without(&self, kind: &str) -> Self {
        Self {
            text: self.text.clone(),
            formats: self.formats.iter().filter(|format| format.kind != kind).cloned().collect(),
        }
    }
}

impl Element {
    /// `property(node, name)`: the `breditor/<name>` property.
    pub(crate) fn property(&self, name: &str) -> Option<&Value> {
        self.properties.get(&format!("breditor/{name}"))
    }
    /// `stringProperty`: a string property, or the `native-admission` refusal.
    pub(crate) fn string_property(&self, name: &str) -> Outcome<&str> {
        match self.property(name) {
            Some(Value::String(value)) => Ok(value),
            _ => fail(RichExportErrorCode::NativeAdmission),
        }
    }
    pub(crate) fn is(&self, kind: &str) -> bool {
        self.kind == kind
    }
}

impl Node {
    pub(crate) fn parse(value: &Value) -> Outcome<Self> {
        Self::parse_marked(value).map(|(node, _)| node)
    }
    /// The node, and whether a V6 editable-range mark was dropped from it or below it.
    fn parse_marked(value: &Value) -> Outcome<(Self, bool)> {
        let Some(object) = value.as_object() else {
            return fail(RichExportErrorCode::NativeAdmission);
        };
        if object.get("kind").and_then(Value::as_str) == Some("text") {
            let (Some(text), Some(formats)) = (
                object.get("text").and_then(Value::as_str),
                object.get("formats").and_then(Value::as_array),
            ) else {
                return fail(RichExportErrorCode::NativeAdmission);
            };
            let formats = formats
                .iter()
                .map(|format| {
                    match (
                        format.get("type").and_then(Value::as_str),
                        format.get("properties").and_then(Value::as_object),
                    ) {
                        (Some(kind), Some(properties)) => {
                            Ok(Literal { kind: kind.to_owned(), properties: properties.clone() })
                        }
                        _ => fail(RichExportErrorCode::NativeAdmission),
                    }
                })
                .collect::<Outcome<Vec<_>>>()?;
            // A V6 editable range is a permission anchor, not content: exports omit it.
            let before = formats.len();
            let formats: Vec<_> = formats
                .into_iter()
                .filter(|format| format.kind != crate::rich_content::RICH_EDITABLE_RANGE_FORMAT)
                .collect();
            let dropped = formats.len() != before;
            return Ok((Self::Text(Run { text: text.to_owned(), formats }), dropped));
        }
        let (Some(kind), Some(properties), Some(children)) = (
            object.get("type").and_then(Value::as_str),
            object.get("properties").and_then(Value::as_object),
            object.get("children").and_then(Value::as_array),
        ) else {
            return fail(RichExportErrorCode::NativeAdmission);
        };
        let parsed = children.iter().map(Self::parse_marked).collect::<Outcome<Vec<_>>>()?;
        let dropped = parsed.iter().any(|(_, dropped)| *dropped);
        let children = parsed.into_iter().map(|(node, _)| node).collect();
        // Only an element at or above a run that lost a mark merges; other runs keep counting as
        // written nodes (the output-node bound), exactly as TypeScript `withoutEditableRanges`
        // (which rebuilds every ancestor of a changed run).
        let children = if dropped { merge_runs(children) } else { children };
        Ok((
            Self::Element(Element {
                kind: kind.to_owned(),
                properties: properties.clone(),
                children,
            }),
            dropped,
        ))
    }
    pub(crate) const fn as_run(&self) -> Option<&Run> {
        match self {
            Self::Text(run) => Some(run),
            Self::Element(_) => None,
        }
    }
    pub(crate) const fn as_element(&self) -> Option<&Element> {
        match self {
            Self::Element(element) => Some(element),
            Self::Text(_) => None,
        }
    }
    /// `nodeText`: the concatenated text below this node.
    pub(crate) fn text(&self) -> String {
        match self {
            Self::Text(run) => run.text.clone(),
            Self::Element(element) => element.children.iter().map(Self::text).collect(),
        }
    }
}

/// Neighbouring runs whose formats became equal once the editable-range mark was dropped
/// merge back into one canonical run (the mark is not content, so it never splits output).
fn merge_runs(children: Vec<Node>) -> Vec<Node> {
    let mut merged: Vec<Node> = Vec::with_capacity(children.len());
    for child in children {
        if let (Some(Node::Text(previous)), Node::Text(run)) = (merged.last_mut(), &child)
            && previous.formats == run.formats
        {
            previous.text.push_str(&run.text);
            continue;
        }
        merged.push(child);
    }
    merged
}

/// A JavaScript number for `Number.isInteger` and range checks.
pub(crate) fn number(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64).filter(|number| number.is_finite())
}

/// `typeof v === "number" && Number.isInteger(v) && min <= v && v <= max`, as an integer.
pub(crate) fn integer_in(value: Option<&Value>, min: i64, max: i64) -> Option<i64> {
    let number = number(value)?;
    #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
    (number.fract() == 0.0 && number >= min as f64 && number <= max as f64).then_some(number as i64)
}

/// `String(value)` for the JSON values a document can hold (`undefined` for a missing one).
pub(crate) fn js_string(value: Option<&Value>) -> String {
    match value {
        None => "undefined".to_owned(),
        Some(Value::Null) => "null".to_owned(),
        Some(Value::Bool(flag)) => flag.to_string(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => match (number.as_i64(), number.as_f64()) {
            (Some(integer), _) => integer.to_string(),
            (None, Some(float)) if float.fract() == 0.0 && float.abs() < 1e21 => {
                format!("{float:.0}")
            }
            _ => number.to_string(),
        },
        Some(Value::Array(items)) => {
            items.iter().map(|item| js_string(Some(item))).collect::<Vec<_>>().join(",")
        }
        Some(Value::Object(_)) => "[object Object]".to_owned(),
    }
}

/// JavaScript `String.prototype.trim` whitespace: `WhiteSpace` plus `LineTerminator`.
pub(crate) const fn is_js_trim_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

/// JavaScript `String.prototype.trim`.
pub(crate) fn js_trim(value: &str) -> &str {
    value.trim_matches(is_js_trim_space)
}
