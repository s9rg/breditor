//! V6 slice 19 merge fields and template slots in exports (`templates.ts` in `@breditor/interchange`).
use super::model::{Element, Literal, Node, Run};
use crate::rich_content::templates as law;
use serde_json::Value;

pub(crate) const MERGE_FIELD_FORMAT: &str = law::RICH_MERGE_FIELD_FORMAT;
pub(crate) const TEMPLATE_SLOT_KIND: &str = law::RICH_TEMPLATE_SLOT_KIND;

/// One admitted merge field value (`fieldOf`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Field {
    pub(crate) name: String,
    pub(crate) label: String,
    pub(crate) default: Option<String>,
}

/// `fieldOf`: the admitted field of one literal (exactly its required and optional properties).
pub(crate) fn field_of(format: &Literal) -> Option<Field> {
    if format.kind != MERGE_FIELD_FORMAT
        || format.properties.keys().any(|key| {
            !matches!(
                key.as_str(),
                law::RICH_FIELD_NAME_PROPERTY
                    | law::RICH_FIELD_LABEL_PROPERTY
                    | law::RICH_FIELD_DEFAULT_PROPERTY
            )
        })
    {
        return None;
    }
    let name = format.property(law::RICH_FIELD_NAME_PROPERTY)?.as_str()?;
    let label = format.property(law::RICH_FIELD_LABEL_PROPERTY)?.as_str()?;
    let default = match format.property(law::RICH_FIELD_DEFAULT_PROPERTY) {
        None => None,
        Some(value) => Some(value.as_str()?.to_owned()),
    };
    law::RichMergeField::try_new(name, label, default.as_deref()).ok()?;
    Some(Field { name: name.to_owned(), label: label.to_owned(), default })
}

/// One stored slot (`slotOf`).
pub(crate) struct Slot {
    pub(crate) name: String,
    pub(crate) label: String,
    pub(crate) required: bool,
}

/// `slotOf`: a stored slot's name, label and required flag.
pub(crate) fn slot_of(node: &Element) -> Option<Slot> {
    if node.kind != TEMPLATE_SLOT_KIND {
        return None;
    }
    let name = node.property("slot-name").and_then(Value::as_str)?;
    let label = node.property("slot-label").and_then(Value::as_str)?;
    let required = match node.property("slot-required") {
        None => false,
        Some(Value::Bool(true)) => true,
        Some(_) => return None,
    };
    (law::is_valid_field_name(name) && law::is_valid_field_label(label)).then(|| Slot {
        name: name.to_owned(),
        label: label.to_owned(),
        required,
    })
}

pub(crate) enum FieldUnit {
    Nodes(Vec<Node>),
    Field { field: Field, pieces: Vec<Node> },
}

/// `hasMergeField`.
pub(crate) fn has_merge_field(nodes: &[Node]) -> bool {
    nodes.iter().any(|node| node.as_run().is_some_and(|run| run.has(MERGE_FIELD_FORMAT)))
}

/// `fieldUnits`: whole field units (consecutive runs of one literal that are whole copies of
/// its label) among other nodes; a stretch that is not whole copies stays ordinary nodes.
pub(crate) fn field_units(nodes: &[Node]) -> Vec<FieldUnit> {
    fn plain(out: &mut Vec<FieldUnit>, node: Node) {
        if let Some(FieldUnit::Nodes(last)) = out.last_mut() {
            last.push(node);
        } else {
            out.push(FieldUnit::Nodes(vec![node]));
        }
    }
    fn literal(node: &Node) -> Option<&Literal> {
        node.as_run().and_then(|run| run.literal(MERGE_FIELD_FORMAT))
    }
    let mut out = Vec::new();
    let mut index = 0;
    while let Some(node) = nodes.get(index) {
        let Some((first, field)) = literal(node).and_then(|first| Some((first, field_of(first)?)))
        else {
            plain(&mut out, node.clone());
            index += 1;
            continue;
        };
        let mut end = index + 1;
        while nodes.get(end).and_then(literal) == Some(first) {
            end += 1;
        }
        let stretch: Vec<&Run> = nodes[index..end].iter().filter_map(Node::as_run).collect();
        let unit = field.label.as_str();
        let text: String = stretch.iter().map(|run| run.text.as_str()).collect();
        if !text.len().is_multiple_of(unit.len()) || text != unit.repeat(text.len() / unit.len()) {
            for node in &nodes[index..end] {
                plain(&mut out, node.clone());
            }
            index = end;
            continue;
        }
        let (mut pieces, mut filled) = (Vec::new(), 0);
        for run in stretch {
            let formats = run.without(MERGE_FIELD_FORMAT).formats;
            let mut rest = run.text.as_str();
            while !rest.is_empty() {
                let take = rest.len().min(unit.len() - filled);
                let (piece, tail) = rest.split_at(take);
                pieces.push(Node::Text(Run { text: piece.to_owned(), formats: formats.clone() }));
                rest = tail;
                filled += take;
                if filled == unit.len() {
                    out.push(FieldUnit::Field {
                        field: field.clone(),
                        pieces: std::mem::take(&mut pieces),
                    });
                    filled = 0;
                }
            }
        }
        index = end;
    }
    out
}

/// `withoutTemplates`: each field keeps its label as plain text and each slot its content,
/// reporting `loss` once per field run and slot.
pub(crate) fn without_templates(nodes: &[Node], loss: &mut impl FnMut()) -> Vec<Node> {
    nodes
        .iter()
        .flat_map(|node| match node {
            Node::Text(run) => {
                if run.has(MERGE_FIELD_FORMAT) {
                    loss();
                    vec![Node::Text(run.without(MERGE_FIELD_FORMAT))]
                } else {
                    vec![node.clone()]
                }
            }
            Node::Element(element) => {
                let children = without_templates(&element.children, loss);
                if element.kind == TEMPLATE_SLOT_KIND {
                    loss();
                    children
                } else {
                    vec![Node::Element(Element { children, ..element.clone() })]
                }
            }
        })
        .collect()
}
