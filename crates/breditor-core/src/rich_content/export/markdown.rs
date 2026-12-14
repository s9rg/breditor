//! `commonmark-tables-strike-tasks-and-sanitized-html-v1`: the port of `exportMarkdownRoot`
//! (`markdown.ts`) without the opt-in contents section.
use super::{
    Budget, ImageUrls, Outcome, RichExportErrorCode, RichExportOptions, bounded, fail,
    html::{HtmlWriter, image_link},
    limits,
    markdown_it::{InlineToken, autolink_round_trips, image_round_trips, parse_inline},
    model::{Element, Literal, Node, integer_in, js_string, js_trim},
    policy::{
        FOOTNOTE_FORMAT, HREF, LINK_FORMAT, NEW_WINDOW, footnote_of, has_anchor, has_internal_link,
        is_stored_href, safe_url,
    },
};
use serde_json::Value;

const STRONG: &str = "breditor/strong";
const ITALIC: &str = "breditor-inline/italic";
const STRIKE: &str = "breditor-inline/strike";
const CODE: &str = "breditor-inline/code";
/// The properties of an image Markdown can spell (`imageKeys`; a V6 reference image's
/// `image-src` is its destination).
const IMAGE_KEYS: [&str; 8] = [
    "breditor/block-id",
    "breditor/image-id",
    "breditor/asset-id",
    "breditor/asset-generation",
    "breditor/decorative",
    "breditor/alt-text",
    "breditor/image-href",
    "breditor/image-src",
];

/// `exportMarkdownRoot` with default options.
pub(crate) fn export_root(
    nodes: &[Node],
    budget: &mut Budget,
    options: RichExportOptions,
    images: Option<&ImageUrls<'_>>,
) -> Outcome<String> {
    let bookmarks = options.bookmarks;
    // V6 slice 19: Markdown has no fields or slots: each field keeps its label as text and each
    // slot its content.
    let stripped =
        super::templates::without_templates(nodes, &mut || budget.loss("markdown-feature"));
    let nodes = stripped.as_slice();
    let mut html = HtmlWriter::new(std::mem::take(budget), bookmarks, images);
    html.markdown_block = true;
    html.rich_notes = super::notes::RichNotes::of(nodes);
    // The dialect has no equation numbers: each block equation reports `equation-number`.
    html.equations = options.equation_numbers.then_some(0);
    let gfm_notes = gfm_footnotes(nodes, html.rich_notes.as_ref());
    if let Some(notes) = html.rich_notes.as_mut() {
        notes.skip_footnotes = gfm_notes;
    }
    // Cross-reference links use explicit HTML heading ids. The contents prefix is reserved
    // from authored HTML ids, regardless of whether the document has a contents block.
    html.project_heading_references(nodes);
    let mut writer = MarkdownWriter { html, bookmarks, gfm_notes };
    let result = writer.export(nodes);
    *budget = std::mem::take(&mut writer.html.budget);
    result
}

struct MarkdownWriter<'a> {
    /// The HTML writer of fallback blocks; it owns the budget and the shared footnote numbering.
    html: HtmlWriter<'a>,
    bookmarks: bool,
    /// V6 slice 18: every referenced footnote body is one simple paragraph, so footnotes are
    /// GFM `[^note-N]`; endnotes (and footnotes otherwise) are HTML with `markdown-feature`.
    gfm_notes: bool,
}

/// Whether every referenced rich footnote's body is one paragraph GFM can hold.
fn gfm_footnotes(root: &[Node], notes: Option<&super::notes::RichNotes>) -> bool {
    let Some(notes) = notes else { return true };
    let bodies = super::notes::stored(root);
    notes.ordered[0].iter().all(|id| {
        bodies.iter().find(|(stored, _, _)| stored == id).is_some_and(|(_, _, note)| {
            matches!(note.children.as_slice(), [Node::Element(p)]
                if p.is("breditor/paragraph")
                    && !p.children.is_empty()
                    && simple_inline(p, true, false)
                    && verification_markdown(&p.children)
                        .is_ok_and(|markdown| inline_round_trips(&p.children, &markdown)))
        })
    })
}

impl MarkdownWriter<'_> {
    /// A fenced embed reports `markdown-feature`; the dialect has no equation numbers, so a
    /// numbered math block also reports `equation-number`.
    fn fenced_embed_losses(&mut self, n: &Element) {
        self.html.budget.loss("markdown-feature");
        if self.html.equations.is_some()
            && n.property("embed-kind").and_then(Value::as_str) == Some("math")
        {
            self.html.budget.loss("equation-number");
        }
    }

    fn export(&mut self, nodes: &[Node]) -> Outcome<String> {
        let content = self.sequence(nodes, 0)?;
        let content = self.rich_note_tail(nodes, content)?;
        let mut lines = Vec::new();
        for (i, text) in self.html.notes.iter().enumerate() {
            lines.push(format!("[^{}]: {}", i + 1, escape(text)?));
        }
        let result =
            if lines.is_empty() { content } else { format!("{content}\n\n{}", lines.join("\n")) };
        if result.contains('\0') {
            return fail(RichExportErrorCode::UnsupportedContent);
        }
        bounded(result)
    }
    /// Adjacent lists sharing a marker merge in Markdown, so each next one alternates `-`/`*` or `.`/`)`.
    fn sequence(&mut self, items: &[Node], depth: usize) -> Outcome<String> {
        let (mut last, mut flip) = ("", false);
        let mut out = Vec::with_capacity(items.len());
        for item in items {
            // V6 slice 18: the notes container is written after the content.
            if item.as_element().is_some_and(|element| element.is(super::notes::NOTES)) {
                continue;
            }
            // V6: Markdown has no contents construct; the block is dropped with a notice.
            if item.as_element().is_some_and(|element| element.kind == "breditor/table-of-contents")
            {
                self.html.budget.loss("markdown-feature");
                continue;
            }
            let kind = match item.as_element().map(|element| element.kind.as_str()) {
                Some("breditor/ordered-list") => "ordered",
                Some("breditor/bullet-list" | "breditor/task-list") => "bullet",
                _ => "",
            };
            flip = !kind.is_empty() && kind == last && !flip;
            last = kind;
            out.push(self.block(item, depth, flip)?);
        }
        Ok(out.join("\n\n"))
    }
    fn fallback(&mut self, node: &Element, depth: usize) -> Outcome<String> {
        self.html.budget.loss("markdown-feature");
        let out = self.html.blocks(&[Node::Element(node.clone())], depth)?;
        Ok(html_block(&out))
    }
    fn marker(&mut self, text: String) -> String {
        format!("[^{}]", self.html.note_number(text))
    }
    /// One rich note reference: a GFM footnote marker, or the HTML marker (`markdown-feature`).
    fn rich_marker(&mut self, id: &str) -> String {
        let number = self.html.rich_notes.as_ref().and_then(|notes| notes.number(id));
        match number {
            Some((1, n)) if self.gfm_notes => {
                if let Some(notes) = self.html.rich_notes.as_mut() {
                    notes.occurrence(id);
                }
                format!("[^note-{n}]")
            }
            _ => {
                self.html.budget.loss("markdown-feature");
                self.html.note_marker(id)
            }
        }
    }
    /// The HTML note sections (endnotes, and footnotes GFM cannot hold) and the GFM footnote
    /// definitions after the content.
    fn rich_note_tail(&mut self, root: &[Node], content: String) -> Outcome<String> {
        let Some(notes) = self.html.rich_notes.as_ref() else { return Ok(content) };
        let ordered = notes.ordered.clone();
        let mut parts = vec![content];
        let sections = self.html.rich_note_sections(root, 0)?;
        if !sections.is_empty() {
            let held = if self.gfm_notes { 0 } else { ordered[0].len() };
            for _ in 0..held + ordered[1].len() {
                self.html.budget.loss("markdown-feature");
            }
            parts.push(html_block(&sections));
        }
        if self.gfm_notes && !ordered[0].is_empty() {
            let bodies = super::notes::stored(root);
            let mut lines = Vec::new();
            for (position, id) in ordered[0].iter().enumerate() {
                let Some((_, _, note)) = bodies.iter().find(|(stored, _, _)| stored == id) else {
                    continue;
                };
                let Some(Node::Element(paragraph)) = note.children.first() else { continue };
                let paragraph = paragraph.clone();
                lines.push(format!(
                    "[^note-{}]: {}",
                    position + 1,
                    self.inline_markdown(&paragraph.children)?
                ));
            }
            parts.push(lines.join("\n"));
        }
        Ok(parts.into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join("\n\n"))
    }
    fn block(&mut self, node: &Node, depth: usize, flip: bool) -> Outcome<String> {
        // V6 slice 17: Markdown has no attribute syntax, so a carrier with stored General HTML
        // attributes (a list's items and a table's rows and cells included) is HTML.
        // A targeted heading also needs a guaranteed fragment destination.
        if depth <= limits::DEPTH
            && let Some(n) = node.as_element()
            && (holds_general_html(n) || self.html.is_heading_reference_target(n))
        {
            return self.fallback(n, depth);
        }
        self.native_block(node, depth, flip)
    }
    fn native_block(&mut self, node: &Node, depth: usize, flip: bool) -> Outcome<String> {
        if depth > limits::DEPTH {
            return fail(RichExportErrorCode::ResourceLimit);
        }
        let Some(n) = node.as_element() else { return fail(RichExportErrorCode::NativeAdmission) };
        match n.kind.as_str() {
            "breditor/paragraph" | "breditor/heading" | "breditor/document-title" => {
                let paragraph = n.is("breditor/paragraph");
                // V6: Markdown has no title construct. The title is written as a leading
                // level-1 heading (re-importing as a heading) with a `markdown-feature` notice.
                let title = n.is("breditor/document-title");
                if title {
                    self.html.budget.loss("markdown-feature");
                }
                // Markdown has no anchor or fragment-link construct: the HTML block keeps both.
                if self.bookmarks && (has_internal_link(&n.children) || has_anchor(&n.children)) {
                    return self.fallback(n, depth);
                }
                if n.children.is_empty()
                    || !simple_inline(n, paragraph, false)
                    || !inline_round_trips(&n.children, &verification_markdown(&n.children)?)
                {
                    return self.fallback(n, depth);
                }
                let inline = self.inline_markdown(&n.children)?;
                if paragraph {
                    return Ok(inline);
                }
                let level = if title { Some(1) } else { integer_in(n.property("level"), 1, 6) };
                let Some(level) = level else {
                    return fail(RichExportErrorCode::NativeAdmission);
                };
                Ok(format!("{} {inline}", "#".repeat(usize::try_from(level).unwrap_or(1))))
            }
            "breditor/horizontal-rule" => Ok("---".to_owned()),
            // V6 slice 16: a block comment is a raw HTML comment block (it ends at `-->`).
            "breditor/html-comment" => match n.property("comment-text") {
                Some(serde_json::Value::String(text))
                    if crate::rich_content::is_valid_html_comment_text(text) =>
                {
                    Ok(format!("<!--{text}-->"))
                }
                _ => super::fail(super::RichExportErrorCode::NativeAdmission),
            },
            // V6 slice 12: untitled math and Mermaid are fenced (re-importing as code blocks, with a
            // `markdown-feature` notice); every other embed is HTML.
            "breditor/embed"
                if n.property("title").is_none()
                    && matches!(
                        n.property("embed-kind").and_then(Value::as_str),
                        Some("math" | "mermaid")
                    ) =>
            {
                self.fenced_embed_losses(n);
                let content = n.property("source").and_then(Value::as_str).unwrap_or_default();
                let content = if content.ends_with('\n') {
                    content.to_owned()
                } else {
                    format!("{content}\n")
                };
                let fence =
                    "`".repeat(longest_backtick_run(&content).map_or(3, |run| (run + 1).max(3)));
                let language = if n.property("embed-kind").and_then(Value::as_str) == Some("math") {
                    "math"
                } else {
                    "mermaid"
                };
                Ok(format!("{fence}{language}\n{content}{fence}"))
            }
            "breditor/code-block" => {
                if n.properties
                    .keys()
                    .any(|key| key != "breditor/block-id" && key != "breditor/language")
                {
                    return self.fallback(n, depth);
                }
                let content: String = n
                    .children
                    .iter()
                    .map(|child| child.as_run().map_or("undefined", |run| run.text.as_str()))
                    .collect();
                // A fenced block appends a final LF to nonempty content; HTML keeps an absent one.
                if (!content.is_empty() && !content.ends_with('\n')) || content.contains('\r') {
                    return self.fallback(n, depth);
                }
                let fence =
                    "`".repeat(longest_backtick_run(&content).map_or(3, |run| (run + 1).max(3)));
                let language = match n.property("language") {
                    None | Some(Value::Null) => String::new(),
                    value => js_string(value),
                };
                Ok(format!("{fence}{language}\n{content}{fence}"))
            }
            "breditor/blockquote" => {
                let inner = self.sequence(&n.children, depth + 1)?;
                Ok(inner
                    .split('\n')
                    .map(|line| if line.is_empty() { ">".to_owned() } else { format!("> {line}") })
                    .collect::<Vec<_>>()
                    .join("\n"))
            }
            "breditor/bullet-list" | "breditor/ordered-list" | "breditor/task-list" => {
                self.list(n, depth, flip)
            }
            "breditor/table" => self.table(n, depth),
            "breditor/image" => self.image(n, depth),
            _ => self.fallback(n, depth),
        }
    }
    /// HTML keeps captions, display size and alt text a Markdown label cannot carry exactly, so only
    /// a plain image with a policy URL whose `![alt](<src>)` (or `[![alt](<src>)](<href>)`) spelling
    /// round-trips is written as Markdown. Without a host image URL policy it is always exact HTML.
    fn image(&mut self, n: &Element, depth: usize) -> Outcome<String> {
        let Some(Value::String(alt)) = n.property("alt-text") else {
            return self.fallback(n, depth);
        };
        let alt = alt.clone();
        if !n.children.is_empty()
            || n.properties.keys().any(|key| !IMAGE_KEYS.contains(&key.as_str()))
            || n.property("decorative") != Some(&Value::Bool(alt.is_empty()))
            || !alt.is_empty() && js_trim(&alt).is_empty()
        {
            return self.fallback(n, depth);
        }
        let Some(src) = self.html.resolve_image(n)? else { return self.fallback(n, depth) };
        let link = image_link(n, &mut self.html.budget)?;
        let href = link.and_then(|_| n.property("image-href").and_then(Value::as_str));
        let image = format!("![{}]({})", escape(&alt)?, destination(&src));
        let markdown = match href {
            Some(href) => format!("[{image}]({})", destination(href)),
            None => image,
        };
        if image_round_trips(&markdown, &src, &alt, href) {
            Ok(markdown)
        } else {
            self.fallback(n, depth)
        }
    }
    fn list(&mut self, n: &Element, depth: usize, flip: bool) -> Outcome<String> {
        let ordered = n.is("breditor/ordered-list");
        let task = n.is("breditor/task-list");
        let start = if ordered {
            match integer_in(n.property("start"), i64::MIN, i64::MAX) {
                Some(start) => start,
                None => return fail(RichExportErrorCode::NativeAdmission),
            }
        } else {
            1
        };
        let bullet = if flip { "*" } else { "-" };
        let count = i64::try_from(n.children.len()).unwrap_or(i64::MAX);
        if start.saturating_add(count) > 999_999_999 {
            return self.fallback(n, depth);
        }
        // CommonMark has only ascending decimal markers: letter, roman or reversed lists keep HTML.
        // V6 `decimal-leading-zero` writes zero-padded `01.` markers; explicit item ordinals
        // and stored bullet markers have no Markdown form and keep HTML.
        let style = n.property("list-style");
        let padded = ordered && style.and_then(Value::as_f64) == Some(6.0);
        if (ordered
            && (n.property("list-reversed").is_some()
                || n.property("list-legal").is_some()
                || (style.is_some() && style.and_then(Value::as_f64) != Some(1.0) && !padded)
                || n.children.iter().any(|item| {
                    item.as_element().is_some_and(|item| item.property("list-item-value").is_some())
                })))
            || (!ordered && n.property("bullet-style").is_some())
            // A V6 skip item (a level with no item of its own) has no Markdown form.
            || n.children.iter().any(|item| item.as_element().is_some_and(super::html::is_skip_item))
        {
            return self.fallback(n, depth);
        }
        let mut items = Vec::with_capacity(n.children.len());
        for (i, item) in n.children.iter().enumerate() {
            let Some(item) = item.as_element() else {
                return fail(RichExportErrorCode::NativeAdmission);
            };
            let checked = item.property("checked") == Some(&Value::Bool(true));
            let head = item.children.first().and_then(Node::as_element);
            let body = if let Some(head) = head.filter(|head| task && head.is("breditor/heading")) {
                // `- [x] ## Title` is a paragraph in CommonMark: a heading-led task item keeps its heading as HTML.
                self.html.budget.loss("markdown-feature");
                let out = self.html.blocks(&[Node::Element(head.clone())], depth + 1)?;
                let mut parts = vec![html_block(&out)];
                if item.children.len() > 1 {
                    parts.push(self.sequence(&item.children[1..], depth + 1)?);
                }
                parts.join("\n\n")
            } else {
                self.sequence(&item.children, depth + 1)?
            };
            let mut lines: Vec<String> = body.split('\n').map(str::to_owned).collect();
            let index = i64::try_from(i).unwrap_or(i64::MAX);
            let mut marker = if ordered {
                let ordinal = start + index;
                let ordinal = if padded { format!("{ordinal:02}") } else { ordinal.to_string() };
                format!("{ordinal}{} ", if flip { ")" } else { "." })
            } else if task {
                format!("{bullet} [{}] ", if checked { "x" } else { " " })
            } else {
                format!("{bullet} ")
            };
            // A task item whose leading block needs HTML carries the checkbox inside that block.
            if task && let Some(open) = lines.first().and_then(|first| html_block_opening(first)) {
                let first = lines.first().cloned().unwrap_or_default();
                let checkbox = format!(
                    "<input type=\"checkbox\" disabled{}>",
                    if checked { " checked" } else { "" }
                );
                lines[0] = format!("{}{checkbox}{}", &first[..open], &first[open..]);
                marker = format!("{bullet} ");
            }
            let indent = if ordered { marker.chars().count() } else { 2 };
            let mut out = format!("{marker}{}", lines.first().map_or("", String::as_str));
            for line in lines.iter().skip(1) {
                out.push('\n');
                if !line.is_empty() {
                    out.push_str(&" ".repeat(indent));
                }
                out.push_str(line);
            }
            items.push(out);
        }
        Ok(items.join("\n"))
    }
    #[allow(clippy::too_many_lines)] // Kept in `markdown.ts` evaluation order (losses and refusals).
    fn table(&mut self, n: &Element, depth: usize) -> Outcome<String> {
        // GFM tables have no caption and no presentation: a captioned table, or one with a
        // V6 table or cell presentation token, keeps exact HTML.
        if n.children
            .last()
            .and_then(Node::as_element)
            .is_some_and(|tail| tail.is("breditor/paragraph"))
            || has_presentation(n)
        {
            return self.fallback(n, depth);
        }
        let (Some(Value::Array(columns)), Some(Value::Array(merges))) =
            (n.property("columns"), n.property("merges"))
        else {
            return fail(RichExportErrorCode::NativeAdmission);
        };
        let rows: Vec<&Element> = n
            .children
            .iter()
            .map(|row| row.as_element().ok_or(super::Fail(RichExportErrorCode::NativeAdmission)))
            .collect::<Outcome<_>>()?;
        let column_ids: Vec<Option<&Value>> =
            columns.iter().map(|column| column.get("id")).collect();
        let cell = |row: &Element, column: Option<&Value>| -> Outcome<Element> {
            row.children
                .iter()
                .filter_map(Node::as_element)
                .find(|cell| cell.property("column-id") == column)
                .cloned()
                .ok_or(super::Fail(RichExportErrorCode::NativeAdmission))
        };
        let mut simple = !rows.is_empty()
            && columns
                .iter()
                .all(|column| column.get("width").and_then(Value::as_f64) == Some(120.0))
            && merges.is_empty();
        if simple {
            'rows: for (i, row) in rows.iter().enumerate() {
                for column in &column_ids {
                    let v = cell(row, *column)?;
                    let only = match v.children.as_slice() {
                        [Node::Element(paragraph)] if paragraph.is("breditor/paragraph") => {
                            Some(paragraph)
                        }
                        _ => None,
                    };
                    let ok = v.property("header") == Some(&Value::Bool(i == 0))
                        && only.is_some_and(|paragraph| {
                            simple_inline(paragraph, false, true)
                                && !paragraph.children.iter().any(|child| {
                                    child.as_run().is_some_and(|run| run.text.contains('|'))
                                })
                        });
                    if !ok {
                        simple = false;
                        break 'rows;
                    }
                }
            }
        }
        if !simple {
            return self.fallback(n, depth);
        }
        let content = |row: &Element, column: Option<&Value>| -> Outcome<Element> {
            let cell = cell(row, column)?;
            match cell.children.first() {
                Some(Node::Element(paragraph)) => Ok(paragraph.clone()),
                _ => fail(RichExportErrorCode::NativeAdmission),
            }
        };
        let mut align = Vec::with_capacity(column_ids.len());
        for column in &column_ids {
            let mut values = Vec::new();
            for row in &rows {
                let value = content(row, *column)?;
                let value = match value.property("block-align") {
                    None | Some(Value::Null) => "none".to_owned(),
                    value => js_string(value),
                };
                if !values.contains(&value) {
                    values.push(value);
                }
            }
            align.push(match values.as_slice() {
                [only] => match only.as_str() {
                    "none" => Some("---"),
                    "5" => Some(":---"),
                    "2" => Some(":---:"),
                    "6" => Some("---:"),
                    _ => None,
                },
                _ => None,
            });
        }
        if align.iter().any(Option::is_none) {
            return self.fallback(n, depth);
        }
        for row in &rows {
            for column in &column_ids {
                let cells = content(row, *column)?.children;
                if !inline_round_trips(&cells, &verification_markdown(&cells)?) {
                    return self.fallback(n, depth);
                }
            }
        }
        let mut lines = Vec::with_capacity(rows.len() + 1);
        for row in &rows {
            let mut values = Vec::with_capacity(column_ids.len());
            for column in &column_ids {
                values.push(self.inline_markdown(&content(row, *column)?.children)?);
            }
            lines.push(format!("| {} |", values.join(" | ")));
        }
        let delimiter =
            format!("| {} |", align.into_iter().flatten().collect::<Vec<_>>().join(" | "));
        lines.insert(1.min(lines.len()), delimiter);
        Ok(lines.join("\n"))
    }
    /// `inlineMarkdown` with footnote markers (numbered with the HTML writer's notes).
    fn inline_markdown(&mut self, nodes: &[Node]) -> Outcome<String> {
        fn literal(node: Option<&Node>) -> Option<&Literal> {
            node.and_then(Node::as_run).and_then(|run| run.literal(FOOTNOTE_FORMAT))
        }
        use super::notes::{NOTE_REFERENCE, reference_at};
        let mut out = String::new();
        for (index, node) in nodes.iter().enumerate() {
            let note = literal(Some(node));
            let after = note
                .filter(|note| literal(nodes.get(index + 1)) != Some(note))
                .and_then(footnote_of);
            let rich = reference_at(node).filter(|reference| {
                nodes.get(index + 1).and_then(reference_at).as_ref() != Some(reference)
            });
            let stripped = match node {
                Node::Text(run) => Node::Text(run.without(NOTE_REFERENCE)),
                Node::Element(_) => node.clone(),
            };
            out += &markdown_run(&stripped, &mut self.html.budget)?;
            if let Some(after) = after {
                out += &self.marker(after.text);
            }
            if let Some((id, _)) = rich {
                out += &self.rich_marker(&id);
            }
        }
        Ok(out)
    }
}

/// `inlineMarkdown(nodes, new Budget())`: the verification spelling without footnote markers.
fn verification_markdown(nodes: &[Node]) -> Outcome<String> {
    let mut scratch = Budget::default();
    let mut out = String::new();
    for node in nodes {
        let stripped = match node {
            Node::Text(run) => Node::Text(run.without(super::notes::NOTE_REFERENCE)),
            Node::Element(_) => node.clone(),
        };
        out += &markdown_run(&stripped, &mut scratch)?;
    }
    Ok(out)
}

fn markdown_run(node: &Node, budget: &mut Budget) -> Outcome<String> {
    let Some(run) = node.as_run() else { return fail(RichExportErrorCode::NativeAdmission) };
    // A same-window link whose text is exactly its canonical target uses `<url>` when that re-parses exactly.
    let auto = run.formats.iter().position(|format| {
        format.kind == LINK_FORMAT
            && format.property(HREF).and_then(Value::as_str) == Some(run.text.as_str())
            && format.property(NEW_WINDOW) != Some(&Value::Bool(true))
            && !run.has(CODE)
            && autolink_form(&run.text)
    });
    let mut value = if auto.is_some() {
        format!("<{}>", run.text)
    } else {
        escape(&run.text)?.replace('\n', "\\\n")
    };
    for (index, format) in run.formats.iter().enumerate().rev() {
        if Some(index) == auto {
            continue;
        }
        match format.kind.as_str() {
            STRONG => value = format!("**{value}**"),
            ITALIC => value = format!("*{value}*"),
            STRIKE => value = format!("~~{value}~~"),
            CODE => {
                let tick = "`".repeat(longest_backtick_run(&run.text).map_or(1, |run| run + 1));
                let pad = if run.text.contains('`') { " " } else { "" };
                value = format!("{tick}{pad}{}{pad}{tick}", run.text);
            }
            LINK_FORMAT => match format.property(HREF).and_then(Value::as_str).and_then(safe_url) {
                Some(href) => {
                    if format.property(NEW_WINDOW) == Some(&Value::Bool(true)) {
                        budget.loss("markdown-feature");
                    }
                    value = format!("[{value}]({})", destination(href));
                }
                None => budget.loss("unsafe-link"),
            },
            _ => {}
        }
    }
    Ok(value)
}

fn longest_backtick_run(text: &str) -> Option<usize> {
    text.split(|c| c != '`').map(str::len).filter(|len| *len > 0).max()
}

fn destination(url: &str) -> String {
    format!("<{}>", url.replace('<', "%3C").replace('>', "%3E"))
}

/// An HTML block ends at a blank line, so blank lines inside fallback HTML become references.
fn html_block(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    for (index, c) in html.char_indices() {
        if c == '\n' && html[index + 1..].trim_start_matches([' ', '\t']).starts_with('\n') {
            out.push_str("&#10;");
        } else {
            out.push(c);
        }
    }
    out
}

/// `/^<(?:p|h[1-6])(?=[\t\n\f\r >])[^>]*>/`: the byte length of a leading `<p …>`/`<hN …>` tag.
fn html_block_opening(line: &str) -> Option<usize> {
    let bytes = line.as_bytes();
    let name = match bytes {
        [b'<', b'p', ..] => 2,
        [b'<', b'h', b'1'..=b'6', ..] => 3,
        _ => return None,
    };
    if !matches!(bytes.get(name), Some(b'\t' | b'\n' | 0x0C | b'\r' | b' ' | b'>')) {
        return None;
    }
    line[name..].find('>').map(|end| name + end + 1)
}

/// The Markdown escape: every inline-syntax character, `://` and line-leading `-`, `=` or `:`.
fn escape(value: &str) -> Outcome<String> {
    if value.contains('\0') {
        return fail(RichExportErrorCode::UnsupportedContent);
    }
    let mut first = String::with_capacity(value.len() * 2);
    for c in value.chars() {
        if matches!(
            c,
            '\\' | '`'
                | '*'
                | '_'
                | '['
                | ']'
                | '{'
                | '}'
                | '('
                | ')'
                | '#'
                | '+'
                | '.'
                | '!'
                | '<'
                | '>'
                | '~'
                | '|'
                | '&'
        ) {
            first.push('\\');
        }
        first.push(c);
    }
    let mut second = String::with_capacity(first.len());
    for (index, c) in first.char_indices() {
        if c == ':' && first[index + 1..].starts_with("//") {
            second.push('\\');
        }
        second.push(c);
    }
    let mut out = String::with_capacity(second.len());
    let mut line_start = true;
    for c in second.chars() {
        if line_start && matches!(c, '-' | '=' | ':') {
            out.push('\\');
        }
        out.push(c);
        line_start = matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}');
    }
    Ok(out)
}

const SIMPLE_FORMATS: [&str; 7] =
    [STRONG, ITALIC, STRIKE, CODE, LINK_FORMAT, FOOTNOTE_FORMAT, super::notes::NOTE_REFERENCE];
/// Hard breaks are paragraph-only; alignment is table-column-only.
fn simple_inline(node: &Element, breaks: bool, align: bool) -> bool {
    if node.properties.keys().any(|key| {
        key != "breditor/block-id"
            && key != "breditor/level"
            && !(align && key == "breditor/block-align")
    }) {
        return false;
    }
    let mut text = String::new();
    for child in &node.children {
        let Some(run) = child.as_run() else { return false };
        let ok = (breaks || !run.text.contains('\n'))
            && run.formats.iter().all(|format| SIMPLE_FORMATS.contains(&format.kind.as_str()))
            && (!run.has(CODE) || run.formats.len() == 1)
            && !run.formats.iter().any(|format| {
                format.kind == LINK_FORMAT
                    && format.property(NEW_WINDOW) == Some(&Value::Bool(true))
            });
        if !ok {
            return false;
        }
        text.push_str(&run.text);
    }
    // `/^ | $| {2}|\n |[\t\r]/`: whitespace CommonMark does not keep literally.
    !(text.starts_with(' ')
        || text.ends_with(' ')
        || text.contains("  ")
        || text.contains("\n ")
        || text.contains(['\t', '\r']))
}

/// `autolinkForm`: `<href>` re-parses as one link to `href` whose text is exactly `href`.
fn autolink_form(href: &str) -> bool {
    is_stored_href(Some(&Value::String(href.to_owned())))
        && safe_url(href) == Some(href)
        && autolink_round_trips(href)
}

fn push_segment(out: &mut Vec<(String, String)>, text: &str, formats: String) {
    if text.is_empty() {
        return;
    }
    match out.last_mut() {
        Some(last) if last.1 == formats => last.0.push_str(text),
        _ => out.push((text.to_owned(), formats)),
    }
}

/// `inlineRoundTrips`: re-parse the emitted inline Markdown and require the same text/format sequence.
fn inline_round_trips(nodes: &[Node], markdown: &str) -> bool {
    let mut expected = Vec::new();
    for node in nodes {
        let Some(run) = node.as_run() else { return false };
        let mut keys: Vec<&str> = run
            .formats
            .iter()
            .filter(|format| {
                format.kind != FOOTNOTE_FORMAT && format.kind != super::notes::NOTE_REFERENCE
            })
            .filter(|format| {
                format.kind != LINK_FORMAT
                    || format.property(HREF).and_then(Value::as_str).and_then(safe_url).is_some()
            })
            .map(|format: &Literal| format.kind.as_str())
            .collect();
        keys.sort_unstable();
        push_segment(&mut expected, &run.text, keys.join("+"));
    }
    let tokens = parse_inline(js_trim(markdown));
    let mut active: Vec<(&'static str, i64)> = Vec::new();
    let keys = |active: &[(&'static str, i64)], extra: Option<&'static str>| {
        let mut keys: Vec<&str> = active
            .iter()
            .filter(|(_, count)| *count > 0)
            .map(|(kind, _)| *kind)
            .chain(extra)
            .collect();
        keys.sort_unstable();
        keys.join("+")
    };
    let mut actual = Vec::new();
    for token in tokens {
        let toggle = match token {
            InlineToken::Open(kind) => Some((kind, 1)),
            InlineToken::Close(kind) => Some((kind, -1)),
            _ => None,
        };
        if let Some((kind, delta)) = toggle {
            let kind = match kind {
                "strong" => STRONG,
                "em" => ITALIC,
                "s" => STRIKE,
                _ => LINK_FORMAT,
            };
            match active.iter_mut().find(|(seen, _)| *seen == kind) {
                Some(entry) => entry.1 += delta,
                None => active.push((kind, delta)),
            }
            continue;
        }
        match token {
            InlineToken::Text(text) => push_segment(&mut actual, &text, keys(&active, None)),
            InlineToken::Code(text) => push_segment(&mut actual, &text, keys(&active, Some(CODE))),
            InlineToken::Hardbreak => push_segment(&mut actual, "\n", keys(&active, None)),
            _ => return false,
        }
    }
    actual == expected
}

/// Whether a table or any of its cells stores a V6 presentation token (slice 4).
fn has_presentation(table: &Element) -> bool {
    use crate::rich_content::{RichPresentationField, presentation_css};
    // Default tokens export nothing, so they never force the HTML fallback; a caption above does.
    let stores = |node: &Element, fields: &[RichPresentationField]| {
        fields.iter().any(|field| {
            node.property(field.local_name()).and_then(Value::as_i64).is_some_and(|code| {
                presentation_css(*field, code).is_some()
                    || (*field == RichPresentationField::CaptionSide && code == 1)
            })
        })
    };
    stores(table, &RichPresentationField::TABLE)
        || table.children.iter().filter_map(Node::as_element).any(|row| {
            row.children
                .iter()
                .filter_map(Node::as_element)
                .any(|cell| stores(cell, &RichPresentationField::CELL))
        })
}

/// `holdsGeneralHtml`: stored attributes on this block, on a list's direct items or anywhere in
/// a table (rows, cells and their content are one Markdown table).
fn holds_general_html(node: &Element) -> bool {
    fn any(element: &Element) -> bool {
        element.property("html-attributes").is_some()
            || element.children.iter().filter_map(Node::as_element).any(any)
    }
    let own = |element: &Element| element.property("html-attributes").is_some();
    own(node)
        || (matches!(
            node.kind.as_str(),
            "breditor/bullet-list" | "breditor/ordered-list" | "breditor/task-list"
        ) && node.children.iter().filter_map(Node::as_element).any(own))
        || (node.is("breditor/table") && any(node))
}
