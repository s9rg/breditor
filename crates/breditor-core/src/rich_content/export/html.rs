//! `bounded-semantic-html-v1`: the port of `html_export.ts` (`HtmlExport`, non-email output).
use super::{
    Budget, ImageUrls, Outcome, RichExportErrorCode, RichExportOptions, bounded,
    cross_references as xref, fail, limits,
    model::{Element, Literal, Node, Run, integer_in, js_string},
    policy::{
        AnchorUnit, BOOKMARK_ID_PREFIX, FootnoteUnit, HREF, HtmlCommentUnit, LINK_FORMAT,
        MentionUnit, NEW_WINDOW, RUBY_FORMAT, RubyUnit, anchor_units, escape_attribute as a,
        escape_text as t, explicit_bullet_marker, footnote_units, has_anchor, has_footnotes,
        has_html_comment_anchors, has_ruby, html_comment_units, internal_link, is_bookmark_name,
        is_emittable_href, is_list_container, is_stored_href, language_direction, mention_units,
        opens_new_window, ruby_units, safe_url,
    },
};
use crate::rich_content::RichPresentationField;
use serde_json::Value;
use std::{collections::HashMap, fmt::Write as _};

const SUBSCRIPT: &str = "breditor-inline/subscript";
const SUPERSCRIPT: &str = "breditor-inline/superscript";
const TEXT_COLOR: &str = "breditor-inline/text-color";
const BACKGROUND_COLOR: &str = "breditor-inline/background-color";
const FAMILIES: [&str; 5] = ["", "system-ui", "sans-serif", "serif", "monospace"];

/// `exportHtmlRoot` for `flow` content.
pub(crate) fn export_root(
    nodes: &[Node],
    budget: &mut Budget,
    options: RichExportOptions,
    images: Option<&ImageUrls<'_>>,
) -> Outcome<String> {
    let mut writer = HtmlWriter::new(std::mem::take(budget), options.bookmarks, images);
    writer.equations = options.equation_numbers.then_some(0);
    writer.contents = contents_headings(nodes);
    writer.rich_notes = super::notes::RichNotes::of(nodes);
    writer.project_heading_references(nodes);
    let result = writer.blocks(nodes, 0).and_then(|blocks| {
        let sections = writer.rich_note_sections(nodes, 0)?;
        Ok(blocks + &sections + &writer.notes_section())
    });
    *budget = writer.budget;
    bounded(result?)
}

/// One `HtmlExport` instance: counters, the shared footnote numbering and the conversion budget.
pub(crate) struct HtmlWriter<'a> {
    pub(crate) budget: Budget,
    bookmarks: bool,
    /// The host image URL policy (`exportImage`); without one every image exports as its alt text.
    images: Option<&'a ImageUrls<'a>>,
    visited: usize,
    /// Ancestor list containers of the node being written (bullet markers cycle by this depth).
    list_depth: usize,
    /// Whether the children being written belong to an ordered list (item ordinals show).
    ordered: bool,
    /// Paragraph nesting inside list items, cells and captions (email variants only).
    compact: usize,
    /// Footnote texts in output order; each marker's number is its position + 1.
    pub(crate) notes: Vec<String>,
    /// V6 contents blocks: every heading of the exported tree, collected only when it holds a
    /// contents block (headings then carry a navigation `id`).
    contents: Option<Vec<ContentsHeading>>,
    reference_targets: Option<xref::Targets>,
    /// V6 inline anchor names already written: only a name's first stretch gets its `id`.
    anchors: Vec<String>,
    /// Markdown HTML-block fallback: a blank line would end the block, and character
    /// references are not decoded inside comments, so a comment holding one is dropped with
    /// `html-comment` instead of being rewritten (`markdownBlock`).
    pub(crate) markdown_block: bool,
    /// V6 slice 18: derived numbering of rich notes (`None` without references or notes).
    pub(crate) rich_notes: Option<super::notes::RichNotes>,
    /// Equation numbering (`equationNumbers`): the block equations written so far, or `None` when
    /// off. In a Markdown fallback block each equation reports `equation-number` instead.
    pub(crate) equations: Option<usize>,
}

/// One heading a V6 contents block lists: level, bookmark name, block identity and plain text.
struct ContentsHeading {
    level: i64,
    bookmark: Option<String>,
    block: String,
    text: String,
}

/// `contentsHeadings`: the headings of `nodes` in reading order when any contents block exists.
fn contents_headings(nodes: &[Node]) -> Option<Vec<ContentsHeading>> {
    fn has(nodes: &[Node]) -> bool {
        nodes.iter().any(|node| match node {
            Node::Element(e) => e.kind == "breditor/table-of-contents" || has(&e.children),
            Node::Text(_) => false,
        })
    }
    fn walk(nodes: &[Node], out: &mut Vec<ContentsHeading>) {
        for node in nodes {
            let Node::Element(e) = node else { continue };
            if e.kind == "breditor/heading" {
                if let (Some(level), Some(block)) = (
                    integer_in(e.property("level"), 1, 6),
                    e.property("block-id").and_then(Value::as_str),
                ) {
                    out.push(ContentsHeading {
                        level,
                        bookmark: e.property("bookmark").and_then(Value::as_str).map(str::to_owned),
                        block: block.to_owned(),
                        text: node.text().replace('\n', " "),
                    });
                }
            } else {
                walk(&e.children, out);
            }
        }
    }
    if !has(nodes) {
        return None;
    }
    let mut out = Vec::new();
    walk(nodes, &mut out);
    Some(out)
}

/// `scriptResolved`: a run carrying both sub- and superscript exports as superscript only.
fn script_resolved(formats: &[Literal], budget: &mut Budget) -> Vec<Literal> {
    let has = |kind: &str| formats.iter().any(|format| format.kind == kind);
    if !has(SUPERSCRIPT) || !has(SUBSCRIPT) {
        return formats.to_vec();
    }
    budget.loss("style-approximation");
    formats.iter().filter(|format| format.kind != SUBSCRIPT).cloned().collect()
}

impl<'a> HtmlWriter<'a> {
    pub(crate) const fn new(
        budget: Budget,
        bookmarks: bool,
        images: Option<&'a ImageUrls<'a>>,
    ) -> Self {
        Self {
            budget,
            bookmarks,
            images,
            visited: 0,
            list_depth: 0,
            ordered: false,
            compact: 0,
            notes: Vec::new(),
            contents: None,
            reference_targets: None,
            anchors: Vec::new(),
            markdown_block: false,
            rich_notes: None,
            equations: None,
        }
    }
    pub(super) fn project_heading_references(&mut self, nodes: &[Node]) {
        self.reference_targets = Some(xref::targets(
            nodes,
            self.rich_notes.as_ref(),
            self.bookmarks,
            self.contents.is_some(),
            self.markdown_block,
        ));
    }

    /// Markdown: a block whose fragment a cross-reference links keeps its id as HTML.
    pub(super) fn is_heading_reference_target(&self, node: &Element) -> bool {
        self.reference_targets.as_ref().is_some_and(|targets| targets.forces_html(node))
    }
    /// ` id="xref-…"` (and the HTML marker) of a captioned table or image a field links.
    fn caption_anchor(&self, node: &Element) -> Outcome<String> {
        let Some((id, marker)) = self
            .reference_targets
            .as_ref()
            .and_then(|targets| targets.caption_anchor(node, self.markdown_block))
        else {
            return Ok(String::new());
        };
        let mut out = format!(" id=\"{}\"", a(&id)?);
        if !marker.is_empty() {
            let _ = write!(out, " data-breditor-xref-caption=\"{}\"", a(&marker)?);
        }
        Ok(out)
    }

    fn visit(&mut self) -> Outcome<()> {
        self.visited += 1;
        if self.visited > limits::OUTPUT_NODES {
            fail(RichExportErrorCode::ResourceLimit)
        } else {
            Ok(())
        }
    }
    fn compactly(&mut self, work: impl FnOnce(&mut Self) -> Outcome<String>) -> Outcome<String> {
        self.compact += 1;
        let result = work(self);
        self.compact -= 1;
        result
    }
    /// ` style="…"` from semantic declarations; nothing when there are none.
    fn style(declarations: &[String]) -> String {
        if declarations.is_empty() {
            String::new()
        } else {
            format!(" style=\"{}\"", declarations.join(";"))
        }
    }

    pub(crate) fn inline(&mut self, nodes: &[Node]) -> Outcome<String> {
        if !has_anchor(nodes) {
            return self.stacked(nodes);
        }
        // V6 inline anchors: consecutive runs carrying one name are one `<span id="bm-…">`,
        // written for the name's first stretch only (ids stay unique).
        let mut out = String::new();
        for unit in anchor_units(nodes) {
            match unit {
                AnchorUnit::Nodes(nodes) => out += &self.stacked(&nodes)?,
                AnchorUnit::Anchor { name, runs } => {
                    let inner = self.stacked(&runs)?;
                    if self.bookmarks
                        && is_bookmark_name(Some(&Value::String(name.clone())))
                        && !self.anchors.contains(&name)
                    {
                        let _ = write!(
                            out,
                            "<span id=\"{BOOKMARK_ID_PREFIX}{}\">{inner}</span>",
                            a(&name)?
                        );
                        self.anchors.push(name);
                    } else {
                        out += &inner;
                    }
                }
            }
        }
        Ok(out)
    }
    /// V6 General HTML: equal adjacent inline stacks are one element around their runs.
    fn stacked(&mut self, nodes: &[Node]) -> Outcome<String> {
        if !nodes.iter().any(|node| node.as_run().is_some_and(|run| run.has(HTML_INLINE))) {
            return self.commented(nodes);
        }
        let mut out = String::new();
        let mut index = 0;
        while index < nodes.len() {
            let stack = Self::stack_at(&nodes[index]);
            let mut group = Vec::new();
            while let Some(node) = nodes.get(index) {
                if Self::stack_at(node) != stack {
                    break;
                }
                if node.as_run().is_some_and(|run| run.has(HTML_INLINE)) && stack.is_none() {
                    // An inadmissible stack is removed; its text stays.
                    self.budget.loss("removed-content");
                }
                group.push(match node {
                    Node::Text(run) => Node::Text(run.without(HTML_INLINE)),
                    Node::Element(_) => node.clone(),
                });
                index += 1;
            }
            let inner = self.commented(&group)?;
            match stack {
                Some(stack) => {
                    out += &stack;
                    out += &inner;
                    out += &crate::rich_content::html_stack_close(&stack);
                }
                None => out += &inner,
            }
        }
        Ok(out)
    }
    /// The admitted inline element stack of one inline node, if any.
    fn stack_at(node: &Node) -> Option<String> {
        let literal = node.as_run()?.literal(HTML_INLINE)?;
        if literal.properties.len() != 1 {
            return None;
        }
        literal
            .property(crate::rich_content::RICH_HTML_STACK_PROPERTY)?
            .as_str()
            .filter(|stack| crate::rich_content::is_valid_html_stack(stack))
            .map(str::to_owned)
    }
    /// V6 inline HTML comments: each anchor run with its comment before or after it.
    fn commented(&mut self, nodes: &[Node]) -> Outcome<String> {
        if !has_html_comment_anchors(nodes) {
            return self.notes(nodes);
        }
        let budget = &mut self.budget;
        let units = html_comment_units(nodes, || budget.loss("removed-content"));
        let mut out = String::new();
        for unit in units {
            match unit {
                HtmlCommentUnit::Nodes(nodes) => out += &self.notes(&nodes)?,
                HtmlCommentUnit::Comment { comment, runs } => {
                    let anchor = self.notes(&runs)?;
                    let Some(markup) = self.comment_markup(&comment.text) else {
                        out += &anchor;
                        continue;
                    };
                    if comment.placement == 2 {
                        out += &markup;
                        out += &anchor;
                    } else {
                        out += &anchor;
                        out += &markup;
                    }
                }
            }
        }
        Ok(out)
    }
    /// Admitted comment data as comment markup, or `None` (reported) where it cannot stay exact.
    fn comment_markup(&mut self, text: &str) -> Option<String> {
        if self.markdown_block && has_blank_line(text) {
            self.budget.loss("html-comment");
            return None;
        }
        Some(format!("<!--{text}-->"))
    }
    /// V6 slice 18: a rich note reference is its anchor runs followed by the note marker.
    fn notes(&mut self, nodes: &[Node]) -> Outcome<String> {
        use super::notes::{NOTE_REFERENCE, reference_at};
        if !nodes.iter().any(|node| node.as_run().is_some_and(|run| run.has(NOTE_REFERENCE))) {
            return self.footnotes(nodes);
        }
        let mut out = String::new();
        let mut index = 0;
        while index < nodes.len() {
            let reference = reference_at(&nodes[index]);
            let mut group = Vec::new();
            while let Some(node) = nodes.get(index) {
                if reference_at(node) != reference {
                    break;
                }
                group.push(match node {
                    Node::Text(run) => Node::Text(run.without(NOTE_REFERENCE)),
                    Node::Element(_) => node.clone(),
                });
                index += 1;
            }
            out += &self.footnotes(&group)?;
            if let Some((id, _)) = reference {
                out += &self.note_marker(&id);
            }
        }
        Ok(out)
    }
    /// One rich note marker; a dangling reference shows "?" and reports `note-dangling`.
    pub(crate) fn note_marker(&mut self, id: &str) -> String {
        use super::notes::{note_anchor, reference_anchor};
        let Some(notes) = self.rich_notes.as_mut() else { return String::new() };
        let k = notes.occurrence(id);
        if let Some((kind, n)) = notes.number(id) {
            format!(
                "<sup id=\"{}\"><a href=\"#{}\" role=\"doc-noteref\">{n}</a></sup>",
                reference_anchor(kind, n, k),
                note_anchor(kind, n)
            )
        } else {
            self.budget.loss("note-dangling");
            "<sup><a role=\"doc-noteref\">?</a></sup>".to_owned()
        }
    }
    /// The footnote and endnote sections after the content; unreferenced notes are dropped
    /// with `note-unreferenced`.
    pub(crate) fn rich_note_sections(&mut self, root: &[Node], depth: usize) -> Outcome<String> {
        use super::notes::{note_anchor, reference_anchor, stored};
        let Some(notes) = self.rich_notes.as_ref() else { return Ok(String::new()) };
        let (unreferenced, skip_footnotes) = (notes.unreferenced(), notes.skip_footnotes);
        let ordered = notes.ordered.clone();
        for _ in 0..unreferenced {
            self.budget.loss("note-unreferenced");
        }
        let bodies: HashMap<String, Element> =
            stored(root).into_iter().map(|(id, _, note)| (id, note.clone())).collect();
        let mut out = String::new();
        for (index, role) in [(0, "doc-footnotes"), (1, "doc-endnotes")] {
            if index == 0 && skip_footnotes {
                continue;
            }
            let kind = if index == 0 { 1 } else { 2 };
            let mut items = String::new();
            for (position, id) in ordered[index].iter().enumerate() {
                let n = position + 1;
                let Some(body) = bodies.get(id) else { continue };
                let content = self.body(body, depth)?;
                let count = self.rich_notes.as_ref().map_or(0, |notes| notes.count(id));
                let backlinks = (1..=count)
                    .map(|k| {
                        format!(
                            "<a href=\"#{}\" role=\"doc-backlink\">↩</a>",
                            reference_anchor(kind, n, k)
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(" ");
                let _ = write!(
                    items,
                    "<li id=\"{}\">{content}<p>{backlinks}</p></li>",
                    note_anchor(kind, n)
                );
            }
            if !items.is_empty() {
                let _ = write!(out, "<section role=\"{role}\"><ol>{items}</ol></section>");
            }
        }
        Ok(out)
    }
    fn footnotes(&mut self, nodes: &[Node]) -> Outcome<String> {
        if !has_footnotes(nodes) {
            return self.ruby(nodes);
        }
        let budget = &mut self.budget;
        let units = footnote_units(nodes, || budget.loss("removed-content"));
        let mut out = String::new();
        for unit in units {
            match unit {
                FootnoteUnit::Nodes(nodes) => out += &self.ruby(&nodes)?,
                FootnoteUnit::Footnote { footnote, runs } => {
                    out += &self.ruby(&runs)?;
                    out += &self.marker(footnote.text);
                }
            }
        }
        Ok(out)
    }
    /// Record one note and return its number (Markdown `[^N]` markers share the numbering).
    pub(crate) fn note_number(&mut self, text: String) -> usize {
        self.notes.push(text);
        self.notes.len()
    }
    fn marker(&mut self, text: String) -> String {
        let n = self.note_number(text);
        format!("<sup id=\"fnref-{n}\"><a href=\"#fn-{n}\" role=\"doc-noteref\">{n}</a></sup>")
    }
    /// The notes list after the content (empty without footnotes).
    pub(crate) fn notes_section(&self) -> String {
        if self.notes.is_empty() {
            return String::new();
        }
        let mut items = String::new();
        for (i, text) in self.notes.iter().enumerate() {
            let n = i + 1;
            // Note texts are admitted labels: no U+0000, so escaping cannot refuse here.
            let text = t(text).unwrap_or_default();
            let _ = write!(
                items,
                "<li id=\"fn-{n}\"><p>{text} <a href=\"#fnref-{n}\" role=\"doc-backlink\">↩</a></p></li>"
            );
        }
        format!("<section class=\"footnotes\" role=\"doc-endnotes\"><ol>{items}</ol></section>")
    }
    fn ruby(&mut self, nodes: &[Node]) -> Outcome<String> {
        if !has_ruby(nodes) {
            return self.plain(nodes);
        }
        let mut out = String::new();
        for unit in ruby_units(nodes) {
            match unit {
                RubyUnit::Nodes(nodes) => out += &self.plain(&nodes)?,
                RubyUnit::Ruby { annotation, runs } => {
                    let base = self.plain(&runs)?;
                    let _ = write!(
                        out,
                        "<ruby>{base}<rp>(</rp><rt>{}</rt><rp>)</rp></ruby>",
                        t(&annotation)?
                    );
                }
            }
        }
        Ok(out)
    }
    fn plain(&mut self, nodes: &[Node]) -> Outcome<String> {
        if self.reference_targets.is_none() || !xref::has_references(nodes) {
            return self.fields(nodes);
        }
        let mut out = String::new();
        for unit in xref::units(nodes, &mut self.budget) {
            match unit {
                xref::Unit::Nodes(nodes) => out += &self.fields(&nodes)?,
                xref::Unit::Reference { field, pieces } => {
                    let targets = self.reference_targets.as_ref();
                    let Some(anchor) = targets.and_then(|targets| targets.link(&field)) else {
                        self.budget.loss("removed-content");
                        let plain = xref::unlinked_pieces(pieces, &mut self.budget);
                        out += &self.atoms(&plain)?;
                        continue;
                    };
                    let anchor = a(anchor)?;
                    // A heading's text and number are refreshed; every other field keeps its cache.
                    let pieces = match targets.and_then(|targets| targets.heading(&field)) {
                        Some(heading) => {
                            xref::linked_pieces(&field, heading, pieces, &mut self.budget)
                        }
                        None => xref::unlinked_pieces(pieces, &mut self.budget),
                    };
                    let text = self.atoms(&pieces)?;
                    if self.markdown_block {
                        let _ = write!(out, "<a href=\"#{anchor}\">{text}</a>");
                    } else {
                        let _ = write!(
                            out,
                            "<a href=\"#{anchor}\" data-xref=\"{}\" data-xref-display=\"{}\">{text}</a>",
                            a(&field.target)?,
                            field.display
                        );
                    }
                }
            }
        }
        Ok(out)
    }
    /// V6 slice 19: each whole merge field is one span naming the field around its styled
    /// label pieces.
    fn fields(&mut self, nodes: &[Node]) -> Outcome<String> {
        use super::templates::{FieldUnit, field_units, has_merge_field};
        if !has_merge_field(nodes) {
            return self.atoms(nodes);
        }
        let mut out = String::new();
        for unit in field_units(nodes) {
            match unit {
                FieldUnit::Nodes(nodes) => out += &self.atoms(&nodes)?,
                FieldUnit::Field { field, pieces } => {
                    let default = match &field.default {
                        Some(value) => format!(" data-default=\"{}\"", a(value)?),
                        None => String::new(),
                    };
                    let inner = self.atoms(&pieces)?;
                    let _ = write!(
                        out,
                        "<span data-merge-field=\"{}\"{default}>{inner}</span>",
                        a(&field.name)?
                    );
                }
            }
        }
        Ok(out)
    }
    fn atoms(&mut self, nodes: &[Node]) -> Outcome<String> {
        let mut out = String::new();
        for unit in mention_units(nodes) {
            match unit {
                MentionUnit::Mention { mention, pieces } => {
                    let (kind, id) = (a(&mention.kind)?, a(&mention.id)?);
                    // A V6 mention names its stored prefix; V4/V5 output stays exact.
                    let prefix = match &mention.prefix {
                        Some(prefix) => format!(" data-mention-prefix=\"{}\"", a(prefix)?),
                        None => String::new(),
                    };
                    let inner = self.inline(&pieces)?;
                    let _ = write!(
                        out,
                        "<span class=\"breditor-mention\" data-mention-kind=\"{kind}\" data-mention-id=\"{id}\"{prefix}>{inner}</span>"
                    );
                }
                MentionUnit::Math { source, pieces } => {
                    // Rich V6 slice 12c: the source is the text and the one attribute; import reads
                    // the attribute back, so styles inside the unit survive as its pieces.
                    let inner = self.inline(&pieces)?;
                    let _ = write!(
                        out,
                        "<span class=\"math-inline\" data-breditor-math=\"{}\">{inner}</span>",
                        a(&source)?
                    );
                }
                MentionUnit::Node(node) => {
                    self.visit()?;
                    match &node {
                        Node::Element(_) => {
                            self.budget.loss("block-structure");
                            out += &t(&node.text())?;
                        }
                        Node::Text(run) => out += &self.run(run)?,
                    }
                }
            }
        }
        Ok(out)
    }
    fn run(&mut self, run: &Run) -> Outcome<String> {
        let formats = script_resolved(&run.formats, &mut self.budget);
        let mut value = t(&run.text)?;
        for format in formats.iter().rev() {
            value = self.format(value, format, &formats)?;
        }
        Ok(value)
    }
    fn format(&mut self, value: String, f: &Literal, run: &[Literal]) -> Outcome<String> {
        let simple = match f.kind.as_str() {
            "breditor/strong" => Some("strong"),
            "breditor-inline/italic" => Some("em"),
            "breditor-inline/underline" => Some("u"),
            "breditor-inline/strike" => Some("s"),
            "breditor-inline/code" => Some("code"),
            SUBSCRIPT => Some("sub"),
            SUPERSCRIPT => Some("sup"),
            _ => None,
        };
        if let Some(tag) = simple {
            return Ok(format!("<{tag}>{value}</{tag}>"));
        }
        if self.bookmarks
            && let Some(internal) = internal_link(f)
        {
            return Ok(format!("<a href=\"#{BOOKMARK_ID_PREFIX}{}\">{value}</a>", a(internal)?));
        }
        if f.kind == LINK_FORMAT {
            let Some(href) = f.property(HREF).and_then(Value::as_str).and_then(safe_url) else {
                self.budget.loss("unsafe-link");
                return Ok(value);
            };
            let target =
                if f.property(NEW_WINDOW) == Some(&Value::Bool(true)) && opens_new_window(href) {
                    " target=\"_blank\" rel=\"noopener noreferrer\""
                } else {
                    ""
                };
            return Ok(format!("<a href=\"{}\"{target}>{value}</a>", a(href)?));
        }
        if f.kind == RUBY_FORMAT {
            self.budget.loss("removed-content");
            return Ok(value);
        }
        if f.kind == "breditor/text-direction" {
            // V6 explicit run direction. With a valid language on the same run, the language span
            // carries this `dir` instead of the derived one, so nothing is added here.
            let language = run.iter().any(|other| {
                other.kind == "breditor/text-language"
                    && language_direction(other.property("breditor/language-tag")).is_some()
            });
            return match explicit_direction(f) {
                Some(_) if language => Ok(value),
                Some(direction) => Ok(format!("<span dir=\"{direction}\">{value}</span>")),
                None => {
                    self.budget.loss("unsupported-attribute");
                    Ok(value)
                }
            };
        }
        if f.kind == "breditor/text-language" {
            let tag = f.property("breditor/language-tag");
            let explicit = run
                .iter()
                .find(|other| other.kind == "breditor/text-direction")
                .and_then(explicit_direction);
            // Only a valid tag is written; the explicit direction never rescues an invalid one.
            if let (Some(derived), Some(tag)) =
                (language_direction(tag), tag.and_then(Value::as_str))
            {
                let direction = explicit.unwrap_or(derived);
                return Ok(format!(
                    "<span lang=\"{}\" dir=\"{direction}\">{value}</span>",
                    a(tag)?
                ));
            }
            self.budget.loss("unsupported-attribute");
            return Ok(value);
        }
        let rgb = integer_in(f.property("breditor-inline/rgb24"), 0, 0x00ff_ffff);
        if let (true, Some(rgb)) = (f.kind == TEXT_COLOR || f.kind == BACKGROUND_COLOR, rgb) {
            let hex = format!("{rgb:06x}");
            return Ok(if f.kind == TEXT_COLOR {
                format!("<span style=\"color:#{hex}\">{value}</span>")
            } else {
                // `<mark>` around a span with the exact colour: producers that ignore `<mark>`
                // styles (LibreOffice) keep the span's background; import reads one highlight.
                let inherit = if run.iter().any(|other| other.kind == TEXT_COLOR) {
                    ""
                } else {
                    " style=\"color:inherit\""
                };
                format!(
                    "<mark{inherit}><span style=\"background-color:#{hex}\">{value}</span></mark>"
                )
            });
        }
        if f.kind == "breditor-inline/text-size"
            && let Some(pixels) = integer_in(f.property("breditor-inline/pixels"), 8, 96)
        {
            return Ok(format!("<span style=\"font-size:{pixels}px\">{value}</span>"));
        }
        if f.kind == "breditor-inline/font-family"
            && let Some(family) = integer_in(f.property("breditor-inline/family"), 1, 4)
            && let Some(name) = usize::try_from(family).ok().and_then(|index| FAMILIES.get(index))
        {
            return Ok(format!("<span style=\"font-family:{name}\">{value}</span>"));
        }
        self.budget.loss("unsupported-style");
        Ok(value)
    }
    /// V4 bookmark: `id="bm-<name>"` from an admitted name only.
    fn anchor(&self, node: &Element) -> Outcome<String> {
        let Some(name) = node.property("bookmark") else { return Ok(String::new()) };
        if !self.bookmarks {
            return Ok(String::new());
        }
        if !is_bookmark_name(Some(name)) {
            return fail(RichExportErrorCode::NativeAdmission);
        }
        Ok(format!(" id=\"{BOOKMARK_ID_PREFIX}{}\"", a(name.as_str().unwrap_or_default())?))
    }
    /// `<nav data-breditor-table-of-contents>`: one `<li>` per heading up to `max-level`.
    fn contents(&self, node: &Element) -> Outcome<String> {
        let max = integer_in(node.property("max-level"), 1, 6);
        let attribute = max.map(|level| format!(" data-max-level=\"{level}\"")).unwrap_or_default();
        let mut items = String::new();
        for heading in self.contents.iter().flatten() {
            if heading.level > max.unwrap_or(6) {
                continue;
            }
            // A heading's bookmark anchor when bookmarks are exported, else its `toc-` id.
            let target = match (&heading.bookmark, self.bookmarks) {
                (Some(name), true) => format!("{BOOKMARK_ID_PREFIX}{name}"),
                _ => format!("toc-{}", heading.block),
            };
            let _ = write!(
                items,
                "<li data-level=\"{}\"><a href=\"#{}\">{}</a></li>",
                heading.level,
                a(&target)?,
                t(&heading.text)?
            );
        }
        Ok(format!("<nav data-breditor-table-of-contents{attribute}><ol>{items}</ol></nav>"))
    }
    fn layout(node: &Element) -> String {
        let mut style = vec!["white-space:pre-wrap".to_owned()];
        if let Some(align) = integer_in(node.property("block-align"), 1, 6) {
            let value = ["", "start", "center", "end", "justify", "left", "right"];
            style.push(format!(
                "text-align:{}",
                value.get(usize::try_from(align).unwrap_or(0)).unwrap_or(&"")
            ));
        }
        let dir = integer_in(node.property("block-direction"), 1, 3);
        if let Some(dir @ (1 | 2)) = dir {
            style.push(format!("direction:{}", if dir == 1 { "ltr" } else { "rtl" }));
        }
        if let Some(indent) = integer_in(node.property("block-indent"), 0, 12) {
            style.push(format!("margin-inline-start:{}em", indent * 2));
        }
        if let Some(height) = integer_in(node.property("line-height-percent"), 100, 300) {
            style.push(format!("line-height:{height}%"));
        }
        // `dir === 3`: a strict comparison, so only the number 3.
        let auto = node.property("block-direction").and_then(Value::as_f64) == Some(3.0);
        format!("{}{}", Self::style(&style), if auto { " dir=\"auto\"" } else { "" })
    }

    pub(crate) fn blocks(&mut self, nodes: &[Node], depth: usize) -> Outcome<String> {
        if depth > limits::DEPTH {
            return fail(RichExportErrorCode::ResourceLimit);
        }
        let mut out = String::new();
        for node in nodes {
            out += &self.block(node, depth)?;
        }
        Ok(out)
    }
    fn body(&mut self, node: &Element, depth: usize) -> Outcome<String> {
        let list = is_list_container(&node.kind);
        if list {
            self.list_depth += 1;
        }
        let ordered = std::mem::replace(&mut self.ordered, node.is("breditor/ordered-list"));
        let result = self.blocks(&node.children, depth + 1);
        self.ordered = ordered;
        if list {
            self.list_depth -= 1;
        }
        result
    }
    fn block(&mut self, node: &Node, depth: usize) -> Outcome<String> {
        self.visit()?;
        let node = match node {
            Node::Text(run) => {
                self.budget.loss("block-structure");
                return t(&run.text);
            }
            Node::Element(element) => element,
        };
        let markup = self.native_block(node, depth)?;
        // V6 slice 17: a carrier's stored attributes join its own start tag.
        match carrier_tag(node) {
            Some((tag, element)) => self.general_attributes(markup, &tag, &element, node),
            None => Ok(markup),
        }
    }

    /// Merge a carrier's stored General HTML attribute list into the first `<tag` start tag
    /// of `markup`: native attributes stay first and win, except `style`, whose stored
    /// declarations follow the native ones; a skipped stored attribute reports
    /// `html-feature`.
    fn general_attributes(
        &mut self,
        markup: String,
        tag: &str,
        element: &str,
        node: &Element,
    ) -> Outcome<String> {
        let Some(stored) = node.property("html-attributes") else { return Ok(markup) };
        let Some(stored) = stored
            .as_str()
            .filter(|list| crate::rich_content::is_valid_html_attributes(element, list))
        else {
            return fail(RichExportErrorCode::NativeAdmission);
        };
        let (merged, skipped) = merge_start_tag(&markup, tag, stored);
        for _ in 0..skipped {
            self.budget.loss("html-feature");
        }
        Ok(merged)
    }

    #[allow(clippy::too_many_lines)] // One arm per block kind, in `html_export.ts` order.
    fn native_block(&mut self, node: &Element, depth: usize) -> Outcome<String> {
        Ok(match node.kind.as_str() {
            // V6 slice 18: the notes container is written after the content.
            "breditor/notes" => String::new(),
            "breditor/paragraph" => {
                let anchor = self.anchor(node)?;
                let layout = Self::layout(node);
                format!("<p{anchor}{layout}>{}</p>", self.inline(&node.children)?)
            }
            "breditor/heading" => {
                let Some(rank) = integer_in(node.property("level"), 1, 6) else {
                    return fail(RichExportErrorCode::NativeAdmission);
                };
                let mut anchor = self.anchor(node)?;
                // A document with a contents block gives every heading a navigation target.
                if let Some(id) = node.property("block-id").and_then(Value::as_str) {
                    if let Some(heading) =
                        self.reference_targets.as_ref().and_then(|targets| targets.headings.get(id))
                    {
                        anchor = format!(" id=\"{}\"", a(&heading.anchor)?);
                        if !self.markdown_block {
                            let _ = write!(anchor, " data-breditor-xref-heading=\"{}\"", a(id)?);
                        }
                    } else if anchor.is_empty() && self.contents.is_some() {
                        anchor = format!(" id=\"toc-{}\"", a(id)?);
                    }
                }
                let layout = Self::layout(node);
                format!("<h{rank}{anchor}{layout}>{}</h{rank}>", self.inline(&node.children)?)
            }
            // V6: the document title is a marked level-1 heading of plain text.
            "breditor/document-title" => {
                format!("<h1 data-breditor-document-title>{}</h1>", self.inline(&node.children)?)
            }
            "breditor/blockquote" => {
                format!("<blockquote>{}</blockquote>", self.body(node, depth)?)
            }
            // V6 slice 17: a General HTML block is its sealed element around its flow.
            "breditor/html-block" => {
                let Some(name) = node
                    .property("html-name")
                    .and_then(Value::as_str)
                    .filter(|name| crate::rich_content::is_html_block_name(name))
                else {
                    return fail(RichExportErrorCode::NativeAdmission);
                };
                let name = name.to_owned();
                let body = self.body(node, depth)?;
                format!("<{name}>{body}</{name}>")
            }
            // V6 slice 19: a template slot is a marked `div` around its flow.
            "breditor/template-slot" => {
                let Some(slot) = super::templates::slot_of(node) else {
                    return fail(RichExportErrorCode::NativeAdmission);
                };
                let required = if slot.required { " data-required" } else { "" };
                let (name, label) = (a(&slot.name)?, a(&slot.label)?);
                let body = self.body(node, depth)?;
                format!(
                    "<div data-template-slot=\"{name}\" data-label=\"{label}\"{required}>{body}</div>"
                )
            }
            "breditor/details" => {
                let open = node.property("details-open");
                let summary = node
                    .children
                    .first()
                    .and_then(Node::as_element)
                    .is_some_and(|first| first.is("breditor/details-summary"));
                if open.is_some_and(|open| open != &Value::Bool(true)) || !summary {
                    return fail(RichExportErrorCode::NativeAdmission);
                }
                let open = if open.is_some() { " open" } else { "" };
                format!("<details{open}>{}</details>", self.body(node, depth)?)
            }
            "breditor/details-summary" => {
                let text = Node::Element(node.clone()).text();
                let preserve = text.starts_with(' ')
                    || text.ends_with(' ')
                    || text.contains("  ")
                    || text.contains(['\t', '\n', '\u{0C}', '\r']);
                let style = if preserve { " style=\"white-space:pre-wrap\"" } else { "" };
                format!("<summary{style}>{}</summary>", self.inline(&node.children)?)
            }
            "breditor/code-block" => {
                let anchor = self.anchor(node)?;
                let layout = Self::layout(node);
                let language = match node.property("language") {
                    Some(Value::String(language)) => {
                        format!(" class=\"language-{}\"", a(language)?)
                    }
                    _ => String::new(),
                };
                let text = t(&Node::Element(node.clone()).text())?;
                format!("<pre{anchor}{layout}><code{language}>{text}</code></pre>")
            }
            "breditor/horizontal-rule" => "<hr>".to_owned(),
            "breditor/page-break" => {
                "<div style=\"break-after:page;page-break-after:always\"></div>".to_owned()
            }
            // V6: a contents block lists the current headings up to its `max-level`.
            "breditor/table-of-contents" => self.contents(node)?,
            // V6 slice 16: a block comment writes its admitted comment data back as a comment.
            "breditor/html-comment" => match node.property("comment-text") {
                Some(Value::String(text))
                    if crate::rich_content::is_valid_html_comment_text(text) =>
                {
                    self.comment_markup(text).unwrap_or_default()
                }
                _ => return fail(RichExportErrorCode::NativeAdmission),
            },
            // V6 slice 12: links, media elements, code blocks or the sanitized snippet.
            "breditor/embed" => self.embed(node)?,
            // V6 slice 15: the opaque custom block value, with its fallback as visible text.
            "breditor/custom-block" => Self::custom_block(node)?,
            // V6 slice 21: the board's deterministic SVG in a marked figure with its title.
            "breditor/whiteboard" => self.whiteboard(node)?,
            "breditor/bullet-list" => {
                // A stored V6 marker always wins; otherwise the derived depth cycle.
                let stored = node.property("bullet-style");
                let marker = match stored {
                    None => explicit_bullet_marker(self.list_depth),
                    Some(value) => match integer_in(Some(value), 1, 3) {
                        Some(code) => ["disc", "circle", "square"]
                            .get(usize::try_from(code - 1).unwrap_or(usize::MAX))
                            .copied(),
                        None => return fail(RichExportErrorCode::NativeAdmission),
                    },
                };
                let style = marker
                    .map(|marker| format!(" style=\"list-style-type:{marker}\""))
                    .unwrap_or_default();
                format!("<ul{style}>{}</ul>", self.body(node, depth)?)
            }
            "breditor/ordered-list" => {
                let start = integer_in(node.property("start"), 1, 9_007_199_254_740_991);
                let style = node.property("list-style");
                let reversed = node.property("list-reversed");
                let Some(start) = start else { return fail(RichExportErrorCode::NativeAdmission) };
                let marker = integer_in(style, 1, 6);
                if (style.is_some() && marker.is_none())
                    || reversed.is_some_and(|reversed| reversed != &Value::Bool(true))
                {
                    return fail(RichExportErrorCode::NativeAdmission);
                }
                let kind = marker
                    .and_then(|marker| usize::try_from(marker - 1).ok())
                    .and_then(|index| ["1", "a", "A", "i", "I"].get(index))
                    .map(|kind| format!(" type=\"{kind}\""))
                    .unwrap_or_default();
                let reversed = if reversed.is_some() { " reversed" } else { "" };
                // V6 stored legal numbering marks the list for Breditor re-import.
                let legal = match node.property("list-legal") {
                    None => "",
                    Some(Value::Bool(true)) => " data-breditor-list-legal=\"\"",
                    Some(_) => return fail(RichExportErrorCode::NativeAdmission),
                };
                // V6 `decimal-leading-zero` has no HTML `type` token: CSS only, after `reversed`.
                let padded = if marker == Some(6) {
                    " style=\"list-style-type:decimal-leading-zero\""
                } else {
                    ""
                };
                format!(
                    "<ol start=\"{start}\"{kind}{reversed}{legal}{padded}>{}</ol>",
                    self.body(node, depth)?
                )
            }
            "breditor/task-list" => format!("<ul>{}</ul>", self.body(node, depth)?),
            "breditor/list-item" => {
                // A V6 explicit ordinal is shown only inside an ordered list (HTML `<li value>`).
                let value = match node.property("list-item-value") {
                    None => None,
                    Some(value) => match integer_in(Some(value), 1, 9_007_199_254_740_991) {
                        Some(value) => Some(value),
                        None => return fail(RichExportErrorCode::NativeAdmission),
                    },
                };
                let value = value
                    .filter(|_| self.ordered)
                    .map(|value| format!(" value=\"{value}\""))
                    .unwrap_or_default();
                // A V6 skip item (only child one nested list) shows no marker of its own.
                let skip = if is_skip_item(node) { " style=\"list-style-type:none\"" } else { "" };
                format!(
                    "<li{value}{skip}>{}</li>",
                    self.compactly(|writer| writer.body(node, depth))?
                )
            }
            "breditor/task-item" => {
                let leading =
                    node.children.first().and_then(Node::as_element).is_some_and(|first| {
                        first.is("breditor/paragraph") || first.is("breditor/heading")
                    });
                if !leading {
                    return fail(RichExportErrorCode::NativeAdmission);
                }
                let checked = if node.property("checked") == Some(&Value::Bool(true)) {
                    " checked"
                } else {
                    ""
                };
                let body = self.compactly(|writer| writer.body(node, depth))?;
                format!("<li><input type=\"checkbox\" disabled{checked}>{body}</li>")
            }
            "breditor/image" => self.image(node, depth)?,
            "breditor/table" => self.table(node, depth)?,
            _ => {
                self.budget.loss("unsupported-element");
                self.body(node, depth)?
            }
        })
    }

    /// The host URL of a media asset binding `{prefix}asset-id`/`{prefix}asset-generation`, through
    /// the image URL policy (`None` without a policy, binding or canonical URL).
    fn media_url(&self, node: &Element, prefix: &str) -> Option<String> {
        let images = self.images?;
        let asset = node.property(&format!("{prefix}asset-id"))?.as_str()?;
        let generation = node.property(&format!("{prefix}asset-generation"))?.as_str()?;
        images(asset, generation)
            .filter(|url| crate::rich_content::RichLinkPolicy::SafeLinkV1.admits_new(url))
    }
    /// `#whiteboard`: the board's SVG export (with round-trip object data) and its title as the
    /// caption; clipped text reports `whiteboard-text-wrap`.
    fn whiteboard(&mut self, node: &Element) -> Outcome<String> {
        use crate::rich_content::whiteboard;
        let stored = stored_element(node);
        let Ok(board) = whiteboard::read(&stored) else {
            return fail(RichExportErrorCode::NativeAdmission);
        };
        if whiteboard::text_clipped(&board) {
            self.budget.loss("whiteboard-text-wrap");
        }
        let svg = whiteboard::export_svg(&board, &whiteboard::stored_objects(&stored));
        Ok(format!(
            "<figure data-breditor-whiteboard=\"\" data-board-height=\"{}\">{svg}<figcaption>{}</figcaption></figure>",
            board.height,
            t(&board.title)?
        ))
    }

    /// One custom block (V6 slice 15): kind, revision and canonical attributes as data
    /// attributes, the fallback as pre-wrapped text, byte-identical to TypeScript.
    fn custom_block(node: &Element) -> Outcome<String> {
        let string = |name: &str| node.property(name).and_then(Value::as_str);
        let (Some(kind), Some(revision), Some(attributes)) = (
            string("custom-kind"),
            integer_in(node.property("custom-revision"), 1, 65_535),
            string("custom-attributes"),
        ) else {
            return fail(RichExportErrorCode::NativeAdmission);
        };
        let fallback = string("custom-fallback").unwrap_or_default();
        Ok(format!(
            "<div class=\"breditor-custom-block\" data-custom-kind=\"{}\" data-custom-revision=\"{revision}\" data-custom-attributes=\"{}\" style=\"white-space:pre-wrap\">{}</div>",
            a(kind)?,
            a(attributes)?,
            t(fallback)?
        ))
    }
    /// One embed (`data-breditor-embed` names its kind; `title` follows when stored).
    #[allow(clippy::too_many_lines)] // One arm per closed kind, in `#embed` order.
    fn embed(&mut self, node: &Element) -> Outcome<String> {
        let string = |name: &str| node.property(name).and_then(Value::as_str);
        let Some(kind) = string("embed-kind") else {
            return fail(RichExportErrorCode::NativeAdmission);
        };
        let title = string("title");
        let mut attributes = format!(" data-breditor-embed=\"{}\"", a(kind)?);
        if let Some(title) = title {
            let _ = write!(attributes, " title=\"{}\"", a(title)?);
        }
        // Placement: the built-in alignment and the host style token, re-checked here.
        if let Some(align) = string("align") {
            if !crate::rich_content::RICH_EMBED_ALIGNMENTS.contains(&align) {
                return fail(RichExportErrorCode::NativeAdmission);
            }
            let _ = write!(attributes, " data-breditor-embed-align=\"{align}\"");
        }
        if let Some(token) = string("style") {
            if !crate::rich_content::rich_embed_style_token_admitted(token) {
                return fail(RichExportErrorCode::NativeAdmission);
            }
            let _ = write!(attributes, " data-breditor-embed-style=\"{token}\"");
        }
        let size = match (
            integer_in(node.property("width"), 1, 4096),
            integer_in(node.property("height"), 1, 4096),
        ) {
            (Some(width), Some(height)) => Some((width, height)),
            _ => None,
        };
        let source = || string("source").map(t).transpose();
        Ok(match kind {
            "video" if string("provider").is_some() => {
                let (Some(provider), Some(media), Some(id)) =
                    (string("provider"), string("provider-media"), string("provider-id"))
                else {
                    return fail(RichExportErrorCode::NativeAdmission);
                };
                let start = integer_in(
                    node.property("start"),
                    1,
                    crate::rich_content::RICH_EMBED_MAX_START,
                );
                let Some(url) =
                    crate::rich_content::rich_embed_provider_url(provider, media, id, start)
                else {
                    return fail(RichExportErrorCode::NativeAdmission);
                };
                let _ = write!(
                    attributes,
                    " data-provider=\"{}\" data-provider-media=\"{}\" data-provider-id=\"{}\"",
                    a(provider)?,
                    a(media)?,
                    a(id)?
                );
                if let Some(start) = start {
                    let _ = write!(attributes, " data-start=\"{start}\"");
                }
                if node.property("privacy") == Some(&Value::Bool(true)) {
                    attributes.push_str(" data-privacy=\"\"");
                }
                if let Some((width, height)) = size {
                    let _ = write!(attributes, " data-width=\"{width}\" data-height=\"{height}\"");
                }
                let label = t(title.unwrap_or(&url))?;
                format!("<figure{attributes}><a href=\"{}\">{label}</a></figure>", a(&url)?)
            }
            "video" | "audio" => {
                let video = kind == "video";
                for prefix in ["", "poster-", "captions-"] {
                    for field in ["asset-id", "asset-generation"] {
                        if let Some(value) = string(&format!("{prefix}{field}")) {
                            let _ = write!(attributes, " data-{prefix}{field}=\"{}\"", a(value)?);
                        }
                    }
                }
                let language = string("captions-language");
                if let Some(language) = language {
                    let _ = write!(attributes, " data-captions-language=\"{}\"", a(language)?);
                }
                attributes.push_str(" controls");
                let src = self.media_url(node, "");
                match &src {
                    Some(src) => {
                        let _ = write!(attributes, " src=\"{}\"", a(src)?);
                    }
                    None => self.budget.loss("media-reference"),
                }
                if video {
                    if string("poster-asset-id").is_some() {
                        match self.media_url(node, "poster-") {
                            Some(poster) => {
                                let _ = write!(attributes, " poster=\"{}\"", a(&poster)?);
                            }
                            None => self.budget.loss("media-reference"),
                        }
                    }
                    if let Some((width, height)) = size {
                        let _ = write!(attributes, " width=\"{width}\" height=\"{height}\"");
                    }
                }
                let track = match (language, self.media_url(node, "captions-")) {
                    (Some(language), Some(track)) => format!(
                        "<track kind=\"captions\" srclang=\"{}\" src=\"{}\">",
                        a(language)?,
                        a(&track)?
                    ),
                    (Some(_), None) => {
                        self.budget.loss("media-reference");
                        String::new()
                    }
                    _ => String::new(),
                };
                let element = if video { "video" } else { "audio" };
                format!("<{element}{attributes}>{track}</{element}>")
            }
            "iframe" => {
                let (Some(url), Some(title)) = (string("url"), title) else {
                    return fail(RichExportErrorCode::NativeAdmission);
                };
                let _ = write!(attributes, " data-url=\"{}\"", a(url)?);
                if let Some((width, height)) = size {
                    let _ = write!(attributes, " data-width=\"{width}\" data-height=\"{height}\"");
                }
                format!("<figure{attributes}><a href=\"{}\">{}</a></figure>", a(url)?, t(title)?)
            }
            "math" | "mermaid" => {
                let Some(text) = source()? else {
                    return fail(RichExportErrorCode::NativeAdmission);
                };
                if kind == "math"
                    && let Some(count) = self.equations.as_mut()
                {
                    if self.markdown_block {
                        self.budget.loss("equation-number");
                    } else {
                        *count += 1;
                        let n = *count;
                        return Ok(format!(
                            "<pre{attributes} data-equation-number=\"{n}\"><code class=\"language-latex\">{text}</code><span class=\"breditor-equation-number\">({n})</span></pre>"
                        ));
                    }
                }
                let language = if kind == "math" { "latex" } else { "mermaid" };
                format!("<pre{attributes}><code class=\"language-{language}\">{text}</code></pre>")
            }
            "html" => {
                // Stored snippets are already in the canonical sanitized subset.
                let Some(snippet) = string("source") else {
                    return fail(RichExportErrorCode::NativeAdmission);
                };
                if !crate::rich_content::rich_embed_html_snippet::admitted(snippet) {
                    return fail(RichExportErrorCode::NativeAdmission);
                }
                format!("<div{attributes}>{snippet}</div>")
            }
            _ => return fail(RichExportErrorCode::NativeAdmission),
        })
    }
    /// `imageUrl` without its loss: the host policy's URL for the image's asset binding, kept only
    /// when it is already its own canonical `safeLinkV1` form (TypeScript `safeUrl` would canonicalize
    /// a non-canonical URL; this port treats it as no URL). No policy reads no property at all.
    /// A V6 reference image (`image-src`) is written with its stored URL unchanged, with or
    /// without a policy.
    pub(crate) fn resolve_image(&self, node: &Element) -> Outcome<Option<String>> {
        if let Some(src) =
            node.property(crate::rich_content::RICH_IMAGE_SRC_PROPERTY).and_then(Value::as_str)
        {
            // The same check as TypeScript `isImageReferenceUrl`.
            return Ok(crate::rich_content::RichImageReference::try_new(src)
                .ok()
                .map(|reference| reference.as_str().to_owned()));
        }
        let Some(images) = self.images else { return Ok(None) };
        let asset = node.string_property("asset-id")?;
        let generation = node.string_property("asset-generation")?;
        Ok(images(asset, generation)
            .filter(|url| crate::rich_content::RichLinkPolicy::SafeLinkV1.admits_new(url)))
    }
    /// Without a host image URL policy (or without a URL for this image) the image is written as its
    /// alternative text with an `image-reference` loss, exactly as TypeScript without `exportImage`.
    fn image(&mut self, node: &Element, depth: usize) -> Outcome<String> {
        let src = self.resolve_image(node)?;
        if src.is_none() {
            self.budget.loss("image-reference");
        }
        let alt = node.string_property("alt-text")?.to_owned();
        let caption = if node.children.is_empty() {
            String::new()
        } else {
            self.compactly(|writer| writer.blocks(&node.children, depth + 1))?
        };
        let link = image_link(node, &mut self.budget)?;
        let target = self.caption_anchor(node)?;
        let Some(src) = src else {
            let alt = t(&alt)?;
            return Ok(match link {
                Some(open) => format!(
                    "<p{target} style=\"white-space:pre-wrap\">{open}{alt}</a></p>{caption}"
                ),
                None => format!("<p{target} style=\"white-space:pre-wrap\">{alt}</p>{caption}"),
            });
        };
        let size = match (
            integer_in(node.property("width"), 1, 4096),
            integer_in(node.property("height"), 1, 4096),
        ) {
            (Some(width), Some(height)) => format!(" width=\"{width}\" height=\"{height}\""),
            _ => String::new(),
        };
        let image = format!("<img src=\"{}\" alt=\"{}\"{size}>", a(&src)?, a(&alt)?);
        let image = match link {
            Some(open) => format!("{open}{image}</a>"),
            None => image,
        };
        let caption = if caption.is_empty() {
            caption
        } else {
            format!("<figcaption>{caption}</figcaption>")
        };
        // V6 slice 6: a wrapped image floats to the start or end edge (direction-aware); an
        // inline image is an inline block.
        let layout = match integer_in(
            node.property(crate::rich_content::RICH_IMAGE_LAYOUT_PROPERTY),
            1,
            4,
        ) {
            Some(2) => " style=\"float:inline-start;margin-inline-end:16px\"",
            Some(3) => " style=\"float:inline-end;margin-inline-start:16px\"",
            Some(4) => " style=\"display:inline-block\"",
            _ => "",
        };
        Ok(format!("<figure{target}{layout}>{image}{caption}</figure>"))
    }

    #[allow(clippy::too_many_lines)] // Kept in `#table` evaluation order (losses and refusals).
    fn table(&mut self, node: &Element, depth: usize) -> Outcome<String> {
        let elements: Vec<&Element> = node.children.iter().filter_map(Node::as_element).collect();
        let caption_node = elements.last().copied().filter(|last| last.is("breditor/paragraph"));
        let rows =
            if caption_node.is_some() { &elements[..elements.len() - 1] } else { &elements[..] };
        let (Some(Value::Array(columns)), Some(Value::Array(merges))) =
            (node.property("columns"), node.property("merges"))
        else {
            return fail(RichExportErrorCode::NativeAdmission);
        };
        if rows.is_empty() {
            self.budget.loss("table-geometry");
            return match caption_node {
                Some(caption) => self.blocks(&[Node::Element(caption.clone())], depth + 1),
                None => Ok(String::new()),
            };
        }
        let caption = match caption_node {
            Some(caption) => {
                let content = self.compactly(|writer| {
                    writer.blocks(&[Node::Element(caption.clone())], depth + 1)
                })?;
                // V6 slice 4: a stored `caption-side` top shows the caption above.
                let side = if presentation_code(node, RichPresentationField::CaptionSide) == Some(1)
                {
                    "top"
                } else {
                    "bottom"
                };
                format!("<caption style=\"caption-side:{side}\">{content}</caption>")
            }
            None => String::new(),
        };
        let row_ids =
            rows.iter().map(|row| row.string_property("row-id")).collect::<Outcome<Vec<_>>>()?;
        let column_ids: Vec<Option<&Value>> =
            columns.iter().map(|column| column.get("id")).collect();
        let mut occupied: HashMap<(usize, usize), Bounds> = HashMap::new();
        for merge in merges {
            let row_of = |name: &str| {
                let key = js_string(merge.get(name));
                row_ids.iter().position(|id| *id == key)
            };
            let column_of = |name: &str| {
                let key = Value::String(js_string(merge.get(name)));
                column_ids.iter().position(|id| *id == Some(&key))
            };
            let (Some(r), Some(end_r), Some(c), Some(end_c)) = (
                row_of("first-row"),
                row_of("last-row"),
                column_of("first-column"),
                column_of("last-column"),
            ) else {
                return fail(RichExportErrorCode::NativeAdmission);
            };
            if end_r < r || end_c < c {
                return fail(RichExportErrorCode::NativeAdmission);
            }
            let bounds = Bounds { r, c, rs: end_r - r + 1, cs: end_c - c + 1 };
            for y in r..=end_r {
                for x in c..=end_c {
                    occupied.insert((y, x), bounds);
                }
            }
        }
        let cells = rows
            .iter()
            .map(|row| {
                column_ids
                    .iter()
                    .map(|column| {
                        row.children
                            .iter()
                            .filter_map(Node::as_element)
                            .find(|cell| cell.property("column-id") == *column)
                            .ok_or(super::Fail(RichExportErrorCode::NativeAdmission))
                    })
                    .collect::<Outcome<Vec<_>>>()
            })
            .collect::<Outcome<Vec<_>>>()?;
        let mut body = String::new();
        for (r, row) in cells.iter().enumerate() {
            body += "<tr>";
            for (c, cell) in row.iter().enumerate() {
                let merge = occupied.get(&(r, c)).copied();
                if merge.is_some_and(|merge| merge.r != r || merge.c != c) {
                    continue;
                }
                let tag =
                    if cell.property("header") == Some(&Value::Bool(true)) { "th" } else { "td" };
                let mut sources: Vec<&Element> = Vec::new();
                let content = if let Some(merge) = merge {
                    let mut partitions = String::new();
                    for y in r..r + merge.rs {
                        for x in c..c + merge.cs {
                            let Some(source) = cells.get(y).and_then(|row| row.get(x)).copied()
                            else {
                                return fail(RichExportErrorCode::NativeAdmission);
                            };
                            sources.push(source);
                            let header =
                                u8::from(source.property("header") == Some(&Value::Bool(true)));
                            let inner = self
                                .compactly(|writer| writer.blocks(&source.children, depth + 1))?;
                            let _ = write!(
                                partitions,
                                "<div data-breditor-cell-partition=\"1\" data-breditor-cell-row=\"{}\" data-breditor-cell-column=\"{}\" data-breditor-cell-header=\"{header}\">{inner}</div>",
                                y - r,
                                x - c
                            );
                        }
                    }
                    partitions
                } else {
                    sources.push(cell);
                    self.compactly(|writer| writer.blocks(&cell.children, depth + 1))?
                };
                let spans = merge
                    .map(|merge| format!(" rowspan=\"{}\" colspan=\"{}\"", merge.rs, merge.cs))
                    .unwrap_or_default();
                let mut declarations: Vec<String> = cell_alignment(&sources)
                    .map(|align| format!("text-align:{align}"))
                    .into_iter()
                    .collect();
                declarations.extend(presentation_declarations(cell, &RichPresentationField::CELL));
                let align = style_attribute(&declarations);
                let markup = format!("<{tag}{spans}{align}>{content}</{tag}>");
                // V6 slice 17: the anchor cell's stored attributes; a covered source's are lost.
                for source in
                    sources.iter().filter(|source| !std::ptr::eq::<Element>(**source, *cell))
                {
                    if source.property("html-attributes").is_some() {
                        self.budget.loss("html-feature");
                    }
                }
                let markup = self.general_attributes(markup, tag, "td", cell)?;
                body += &markup;
            }
            body += "</tr>";
        }
        let mut colgroup = String::new();
        for column in columns {
            let Some(width) = integer_in(column.get("width"), 32, 4096) else {
                return fail(RichExportErrorCode::NativeAdmission);
            };
            let _ = write!(colgroup, "<col width=\"{width}\">");
        }
        let style =
            style_attribute(&presentation_declarations(node, &RichPresentationField::TABLE));
        // V6 slice 5: a layout table is presentational for assistive technology.
        let role =
            if node.property(crate::rich_content::RICH_TABLE_ROLE_PROPERTY).and_then(Value::as_i64)
                == Some(2)
            {
                " role=\"presentation\""
            } else {
                ""
            };
        let target = self.caption_anchor(node)?;
        Ok(format!(
            "<table{target}{role}{style}>{caption}<colgroup>{colgroup}</colgroup><tbody>{body}</tbody></table>"
        ))
    }
}

/// The stored code of one V6 presentation field (slice 4), when in range.
fn presentation_code(node: &Element, field: RichPresentationField) -> Option<i64> {
    let code = node.property(field.local_name()).and_then(Value::as_i64)?;
    field.token(code).map(|_| code)
}

/// `presentationDeclarations`: the exported CSS of each stored non-default token.
fn presentation_declarations(node: &Element, fields: &[RichPresentationField]) -> Vec<String> {
    fields
        .iter()
        .filter_map(|field| {
            presentation_code(node, *field)
                .and_then(|code| crate::rich_content::presentation_css(*field, code))
        })
        .collect()
}

fn style_attribute(declarations: &[String]) -> String {
    if declarations.is_empty() {
        String::new()
    } else {
        format!(" style=\"{}\"", declarations.join(";"))
    }
}

#[derive(Clone, Copy)]
struct Bounds {
    r: usize,
    c: usize,
    rs: usize,
    cs: usize,
}

/// `cellAlignment`: the alignment every text block of the exported cell shares, when it is
/// physical or center/justify.
fn cell_alignment(cells: &[&Element]) -> Option<&'static str> {
    fn walk<'a>(nodes: &'a [Node], value: &mut Option<&'a Value>, uniform: &mut bool) {
        for node in nodes {
            let Some(element) = node.as_element() else { continue };
            if !*uniform {
                continue;
            }
            if element.is("breditor/paragraph")
                || element.is("breditor/heading")
                || element.is("breditor/code-block")
            {
                match (element.property("block-align"), *value) {
                    (None, _) => *uniform = false,
                    (Some(own), Some(seen)) if own != seen => *uniform = false,
                    (Some(own), _) => *value = Some(own),
                }
            } else {
                walk(&element.children, value, uniform);
            }
        }
    }
    let (mut value, mut uniform) = (None, true);
    for cell in cells {
        walk(&cell.children, &mut value, &mut uniform);
    }
    if !uniform {
        return None;
    }
    match js_string(value.filter(|value| value.is_number())).as_str() {
        "2" => Some("center"),
        "4" => Some("justify"),
        "5" => Some("left"),
        "6" => Some("right"),
        _ => None,
    }
}

/// `imageLink`: the opening `<a>` of a V4 image link from admitted canonical values only.
pub(crate) fn image_link(node: &Element, budget: &mut Budget) -> Outcome<Option<String>> {
    let href = node.property("image-href");
    let new_window = node.property("image-link-new-window");
    if href.is_none() && new_window.is_none() {
        return Ok(None);
    }
    if !is_stored_href(href)
        || new_window.is_some_and(|value| value != &Value::Bool(true))
        || node.property("decorative") != Some(&Value::Bool(false))
    {
        return fail(RichExportErrorCode::NativeAdmission);
    }
    let href = href.and_then(Value::as_str).unwrap_or_default();
    if !is_emittable_href(href) {
        budget.loss("unsafe-link");
        return Ok(None);
    }
    let target = if new_window.is_some() && opens_new_window(href) {
        " target=\"_blank\" rel=\"noopener noreferrer\""
    } else {
        ""
    };
    Ok(Some(format!("<a href=\"{}\"{target}>", a(href)?)))
}

/// The `dir` token of one V6 `breditor/text-direction` literal (1 ltr, 2 rtl).
fn explicit_direction(format: &Literal) -> Option<&'static str> {
    match format.property("breditor/direction").and_then(Value::as_i64) {
        Some(1) => Some("ltr"),
        Some(2) => Some("rtl"),
        _ => None,
    }
}

/// A V6 skip item: a list item whose only child is one bullet or ordered list.
pub(crate) fn is_skip_item(node: &Element) -> bool {
    node.is("breditor/list-item")
        && matches!(node.children.as_slice(), [Node::Element(only)]
            if only.is("breditor/bullet-list") || only.is("breditor/ordered-list"))
}

/// `/\n[ \t]*\n/`: a line holding only spaces and tabs (it ends a Markdown HTML block).
fn has_blank_line(text: &str) -> bool {
    let lines: Vec<&str> = text.split('\n').collect();
    lines.len() > 2
        && lines[1..lines.len() - 1]
            .iter()
            .any(|line| line.trim_start_matches([' ', '\t']).is_empty())
}

/// The V6 inline element stack format.
const HTML_INLINE: &str = "breditor/html-inline";

/// The start tag and checked element of a carrier that may hold General HTML attributes.
fn carrier_tag(node: &Element) -> Option<(String, String)> {
    let (tag, element) = match node.kind.as_str() {
        "breditor/paragraph" => ("p".to_owned(), "p"),
        "breditor/heading" => {
            (format!("h{}", integer_in(node.property("level"), 1, 6).unwrap_or(1)), "p")
        }
        "breditor/code-block" => ("pre".to_owned(), "p"),
        "breditor/bullet-list" | "breditor/task-list" => ("ul".to_owned(), "ul"),
        "breditor/ordered-list" => ("ol".to_owned(), "ol"),
        "breditor/list-item" | "breditor/task-item" => ("li".to_owned(), "li"),
        "breditor/table" => ("table".to_owned(), "table"),
        "breditor/image" => ("img".to_owned(), "img"),
        "breditor/html-block" => {
            let name = node.property("html-name").and_then(Value::as_str)?;
            return Some((name.to_owned(), name.to_owned()));
        }
        _ => return None,
    };
    Some((tag, element.to_owned()))
}

/// `mergeStartTag`: `markup` with `stored` (a canonical attribute list) merged into its first
/// `<tag` start tag, and how many stored attributes the native tag already wrote.
pub(crate) fn merge_start_tag(markup: &str, tag: &str, stored: &str) -> (String, usize) {
    let open = format!("<{tag}");
    let Some(start) = markup
        .match_indices(&open)
        .map(|(index, _)| index)
        .find(|index| matches!(markup.as_bytes().get(index + open.len()), Some(b' ' | b'>')))
    else {
        return (markup.to_owned(), 0);
    };
    let head_start = start + open.len();
    let Some(end) = markup[head_start..].find('>').map(|end| head_start + end) else {
        return (markup.to_owned(), 0);
    };
    let head = &markup[head_start..end];
    let mut native: Vec<(&str, Option<&str>)> = Vec::new();
    let mut rest = head;
    while let Some(after) = rest.strip_prefix(' ') {
        let name_end = after.find(['=', ' ']).unwrap_or(after.len());
        let name = &after[..name_end];
        let tail = &after[name_end..];
        if let Some(value) = tail.strip_prefix("=\"") {
            let close = value.find('"').unwrap_or(value.len());
            native.push((name, Some(&value[..close])));
            rest = value.get(close + 1..).unwrap_or("");
        } else {
            native.push((name, None));
            rest = tail;
        }
    }
    let mut skipped = 0;
    let native_style = native.iter().any(|(name, value)| *name == "style" && value.is_some());
    let mut style: Option<&str> = None;
    // Stored pairs keep their canonical (ascending) order after the native attributes.
    let mut extra: Vec<(&str, &str)> = Vec::new();
    for (name, value) in crate::rich_content::general_html::attribute_pairs(stored) {
        if name == "style" && native_style {
            style = Some(value);
        } else if native.iter().any(|(native, _)| *native == name) {
            skipped += 1;
        } else {
            extra.push((name, value));
        }
    }
    // Native meaning wins: a stored declaration of a property the native style already
    // sets (a V6 table presentation token, say) is dropped and reported.
    let native_names: Vec<&str> = native
        .iter()
        .filter(|(name, _)| *name == "style")
        .filter_map(|(_, value)| *value)
        .flat_map(|value| value.split(';'))
        .filter_map(|declaration| declaration.split_once(':'))
        .map(|(property, _)| property.trim())
        .collect();
    let kept_style = style.map(|stored| {
        let mut kept = Vec::new();
        for declaration in stored.split(';').map(str::trim).filter(|d| !d.is_empty()) {
            let property = declaration.split_once(':').map_or(declaration, |(p, _)| p.trim());
            if native_names.contains(&property) {
                skipped += 1;
            } else {
                kept.push(declaration);
            }
        }
        kept.join("; ")
    });
    let mut out = String::with_capacity(markup.len() + stored.len() + 2);
    out += &markup[..head_start];
    for (name, value) in &native {
        match (*name, value, kept_style.as_deref()) {
            ("style", Some(value), Some(stored)) if !stored.is_empty() => {
                let _ = write!(out, " style=\"{value};{stored}\"");
            }
            (_, Some(value), _) => {
                let _ = write!(out, " {name}=\"{value}\"");
            }
            (_, None, _) => {
                let _ = write!(out, " {name}");
            }
        }
    }
    for (name, value) in extra {
        let _ = write!(out, " {name}=\"{value}\"");
    }
    out += &markup[end..];
    (out, skipped)
}

/// A Document JSON element in the neutral form the whiteboard law reads.
fn stored_element(node: &Element) -> crate::rich_content::whiteboard::StoredElement {
    use crate::rich_content::whiteboard::{StoredChild, StoredElement};
    StoredElement {
        kind: node.kind.clone(),
        properties: node.properties.clone(),
        children: node
            .children
            .iter()
            .map(|child| match child {
                Node::Text(run) => {
                    StoredChild::Text { text: run.text.clone(), formatted: !run.formats.is_empty() }
                }
                Node::Element(element) => StoredChild::Element(stored_element(element)),
            })
            .collect(),
    }
}
