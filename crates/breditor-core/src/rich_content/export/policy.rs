//! Value policies the TypeScript exporters copy from their native owners: escaping, the shared
//! link policy, mentions, footnotes, ruby, bookmarks, inline language direction and bullet markers.
use super::{
    Outcome, RichExportErrorCode, fail,
    model::{Literal, Node, Run},
};
use crate::rich_content::{RichLinkPolicy, bookmark, text_language};
use serde_json::Value;
use std::cell::Cell;

pub(crate) const MENTION_FORMAT: &str = "breditor/mention";
pub(crate) const INLINE_MATH_FORMAT: &str = "breditor/inline-math";
pub(crate) const FOOTNOTE_FORMAT: &str = "breditor-footnote/footnote";
pub(crate) const RUBY_FORMAT: &str = "breditor-ruby/ruby";
pub(crate) const LINK_FORMAT: &str = "breditor-inline/link";
pub(crate) const HREF: &str = "breditor-inline/href";
pub(crate) const NEW_WINDOW: &str = "breditor-inline/new-window";
pub(crate) const BOOKMARK_ID_PREFIX: &str = "bm-";

/// `escapeText`: `&`, `<`, `>` and CR as references; U+0000 refuses the conversion.
pub(crate) fn escape_text(value: &str) -> Outcome<String> {
    if value.contains('\0') {
        return fail(RichExportErrorCode::UnsupportedContent);
    }
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\r' => out.push_str("&#13;"),
            _ => out.push(c),
        }
    }
    Ok(out)
}

/// `escapeAttribute`: [`escape_text`] plus both quotes.
pub(crate) fn escape_attribute(value: &str) -> Outcome<String> {
    Ok(escape_text(value)?.replace('"', "&quot;").replace('\'', "&#39;"))
}

thread_local! {
    /// Link URL policy of the one synchronous conversion in progress on this thread (the
    /// TypeScript exporters read the owner's `linkPolicyVersion` the same way).
    static LINK_POLICY: Cell<RichLinkPolicy> = const { Cell::new(RichLinkPolicy::SafeLinkV1) };
}

/// Run one conversion under `policy`, restoring the previous policy afterwards.
pub(crate) fn with_link_policy<T>(policy: RichLinkPolicy, convert: impl FnOnce() -> T) -> T {
    let previous = LINK_POLICY.replace(policy);
    let result = convert();
    LINK_POLICY.set(previous);
    result
}

fn link_policy() -> RichLinkPolicy {
    LINK_POLICY.get()
}

/// `safeUrl` (`canonicalSafeLinkHrefV1`, or `canonicalSafeLinkHrefV2` for a rich V5 source) for a
/// stored value: an admitted document only holds targets that are their own canonical form, so the
/// target is kept exactly when the native new-input check admits it.
pub(crate) fn safe_url(value: &str) -> Option<&str> {
    link_policy().admits_new(value).then_some(value)
}

/// Whether an emitted link target may open a new window: a `safeLinkV2` contact link (mailto, tel,
/// sms) always stays in the same window, as it renders.
pub(crate) fn opens_new_window(href: &str) -> bool {
    !crate::rich_content::is_canonical_contact_href(href)
}

/// `isImageLinkHrefFor`: the frozen stored-value subset of the source's link policy.
pub(crate) fn is_stored_href(value: Option<&Value>) -> bool {
    value.and_then(Value::as_str).is_some_and(|href| link_policy().admits_stored(href))
}

/// `isEmittableImageLinkHrefFor`: the new-input subset of the source's link policy.
pub(crate) fn is_emittable_href(href: &str) -> bool {
    link_policy().admits_new(href)
}

pub(crate) fn is_bookmark_name(value: Option<&Value>) -> bool {
    value.and_then(Value::as_str).is_some_and(bookmark::is_valid_name)
}

/// `internalLinkOf`: the target name of a same-window `#name` link literal.
pub(crate) fn internal_link(format: &Literal) -> Option<&str> {
    if format.kind != LINK_FORMAT || format.property(NEW_WINDOW) != Some(&Value::Bool(false)) {
        return None;
    }
    format
        .property(HREF)
        .and_then(Value::as_str)
        .and_then(|href| href.strip_prefix('#'))
        .filter(|name| bookmark::is_valid_name(name))
}

/// `hasInternalLink`: any text run below `nodes` carries an internal link.
/// Whether any text run below these nodes carries a V6 inline bookmark anchor.
pub(crate) fn has_anchor(nodes: &[Node]) -> bool {
    nodes.iter().any(|node| match node {
        Node::Text(run) => run.formats.iter().any(|format| format.kind == ANCHOR_FORMAT),
        Node::Element(element) => has_anchor(&element.children),
    })
}

const ANCHOR_FORMAT: &str = crate::rich_content::RICH_BOOKMARK_ANCHOR_FORMAT;

/// One stretch of inline nodes: ordinary nodes, or consecutive runs carrying one anchor
/// name (the anchor literal removed from each run).
pub(crate) enum AnchorUnit {
    Nodes(Vec<Node>),
    Anchor { name: String, runs: Vec<Node> },
}

/// Split inline nodes into anchor stretches (the anchor literal never reaches a writer).
pub(crate) fn anchor_units(nodes: &[Node]) -> Vec<AnchorUnit> {
    let mut units: Vec<AnchorUnit> = Vec::new();
    for node in nodes {
        let anchor = node.as_run().and_then(|run| {
            run.formats.iter().find(|format| format.kind == ANCHOR_FORMAT).map(|format| {
                let name = format
                    .property(crate::rich_content::RICH_BOOKMARK_ANCHOR_NAME_PROPERTY)
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned();
                let mut run = run.clone();
                run.formats.retain(|format| format.kind != ANCHOR_FORMAT);
                (name, Node::Text(run))
            })
        });
        match (anchor, units.last_mut()) {
            (Some((name, run)), Some(AnchorUnit::Anchor { name: last, runs })) if *last == name => {
                runs.push(run);
            }
            (Some((name, run)), _) => units.push(AnchorUnit::Anchor { name, runs: vec![run] }),
            (None, Some(AnchorUnit::Nodes(nodes))) => nodes.push(node.clone()),
            (None, _) => units.push(AnchorUnit::Nodes(vec![node.clone()])),
        }
    }
    units
}

pub(crate) fn has_internal_link(nodes: &[Node]) -> bool {
    nodes.iter().any(|node| match node {
        Node::Text(run) => run.formats.iter().any(|format| internal_link(format).is_some()),
        Node::Element(element) => has_internal_link(&element.children),
    })
}

/// The `space` class of the mention, footnote and ruby label grammars.
const fn label_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n'
            | '\u{0B}'
            | '\u{0C}'
            | '\r'
            | ' '
            | '\u{85}'
            | '\u{A0}'
            | '\u{1680}'
            | '\u{2000}'
            ..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}'
    )
}
const fn label_forbidden(c: char) -> bool {
    matches!(
        c,
        '\u{0}'..='\u{1F}'
            | '\u{7F}'..='\u{9F}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2066}'..='\u{2069}'
    )
}
/// Nonempty, unpadded, no control or bidi-override character, at most `max` UTF-8 bytes.
fn bounded_label(value: &str, max: usize) -> bool {
    !value.is_empty()
        && !value.starts_with(label_space)
        && !value.ends_with(label_space)
        && !value.contains(label_forbidden)
        && value.len() <= max
}
/// `[A-Za-z0-9][A-Za-z0-9._:-]{0,max-1}`.
fn bounded_identity(value: &str, max: usize) -> bool {
    let bytes = value.as_bytes();
    bytes.first().is_some_and(u8::is_ascii_alphanumeric)
        && bytes.len() <= max
        && bytes
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b':' | b'-'))
}
fn string_of<'a>(format: &'a Literal, name: &str) -> Option<&'a str> {
    format.property(name).and_then(Value::as_str)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Mention {
    pub(crate) kind: String,
    pub(crate) id: String,
    pub(crate) label: String,
    /// Rich V6 stored prefix; `None` is a V4/V5 mention with the implied `@`.
    pub(crate) prefix: Option<String>,
}
impl Mention {
    /// The unit text: the prefix (`@` unless a V6 prefix) plus the label.
    pub(crate) fn unit(&self) -> String {
        format!("{}{}", self.prefix.as_deref().unwrap_or("@"), self.label)
    }
}
/// `mentionOf`: an admitted mention literal (V4/V5 three properties, or V6 four with a prefix).
pub(crate) fn mention_of(format: &Literal) -> Option<Mention> {
    let v6 = format.properties.len() == 4;
    if format.kind != MENTION_FORMAT || !(3..=4).contains(&format.properties.len()) {
        return None;
    }
    let kind = string_of(format, "breditor/mention-kind")?;
    let id = string_of(format, "breditor/mention-id")?;
    let label = string_of(format, "breditor/mention-label")?;
    let prefix = if v6 { Some(string_of(format, "breditor/mention-prefix")?) } else { None };
    let kind_ok = if v6 {
        crate::rich_content::RichMentionKind::parse_open(kind).is_ok()
    } else {
        matches!(kind, "user" | "page" | "tag")
    };
    (kind_ok
        && prefix
            .is_none_or(|prefix| crate::rich_content::RichMentionPrefix::try_new(prefix).is_ok())
        && bounded_identity(id, 128)
        && bounded_label(label, 256))
    .then(|| Mention {
        kind: kind.to_owned(),
        id: id.to_owned(),
        label: label.to_owned(),
        prefix: prefix.map(str::to_owned),
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Footnote {
    pub(crate) id: String,
    pub(crate) text: String,
}
/// `footnoteOf`: an admitted footnote literal.
pub(crate) fn footnote_of(format: &Literal) -> Option<Footnote> {
    if format.kind != FOOTNOTE_FORMAT || format.properties.len() != 2 {
        return None;
    }
    let id = string_of(format, "breditor-footnote/id")?;
    let text = string_of(format, "breditor-footnote/text")?;
    (bounded_identity(id, 64) && bounded_label(text, 4096))
        .then(|| Footnote { id: id.to_owned(), text: text.to_owned() })
}

/// `rubyAnnotationOf`: an admitted ruby annotation.
pub(crate) fn ruby_annotation_of(format: &Literal) -> Option<&str> {
    if format.kind != RUBY_FORMAT || format.properties.len() != 1 {
        return None;
    }
    string_of(format, "breditor-ruby/annotation").filter(|value| bounded_label(value, 256))
}

pub(crate) enum MentionUnit {
    Node(Node),
    Mention {
        mention: Mention,
        pieces: Vec<Node>,
    },
    /// Rich V6 slice 12c: one whole inline formula (its source) in its styled pieces.
    Math {
        source: String,
        pieces: Vec<Node>,
    },
}
/// `inlineMathOf`: the admitted source of an inline math literal (nonblank, one line, bounded).
pub(crate) fn inline_math_of(format: &Literal) -> Option<&str> {
    if format.kind != INLINE_MATH_FORMAT || format.properties.len() != 1 {
        return None;
    }
    string_of(format, "breditor/math-source")
        .filter(|source| crate::rich_content::rich_inline_math_source_admitted(source))
}
enum Atomic {
    Mention(Mention),
    Math(String),
}
impl Atomic {
    fn unit(&self) -> String {
        match self {
            Self::Mention(mention) => mention.unit(),
            Self::Math(source) => source.clone(),
        }
    }
}
/// `mentionUnits`: ordinary nodes and whole atomic units (prefix+label entities and inline
/// formulas) split into their styled pieces.
pub(crate) fn mention_units(nodes: &[Node]) -> Vec<MentionUnit> {
    fn literal(node: &Node) -> Option<&Literal> {
        node.as_run()
            .and_then(|run| run.literal(MENTION_FORMAT).or_else(|| run.literal(INLINE_MATH_FORMAT)))
    }
    fn atomic(format: &Literal) -> Option<Atomic> {
        mention_of(format)
            .map(Atomic::Mention)
            .or_else(|| inline_math_of(format).map(|source| Atomic::Math(source.to_owned())))
    }
    let mut out = Vec::new();
    let mut index = 0;
    while let Some(node) = nodes.get(index) {
        let first = literal(node);
        let Some((first, mention)) = first.and_then(|first| Some((first, atomic(first)?))) else {
            out.push(MentionUnit::Node(node.clone()));
            index += 1;
            continue;
        };
        let mut end = index + 1;
        while nodes.get(end).and_then(literal) == Some(first) {
            end += 1;
        }
        let stretch: Vec<&Run> = nodes[index..end].iter().filter_map(Node::as_run).collect();
        let unit = mention.unit();
        let text: String = stretch.iter().map(|run| run.text.as_str()).collect();
        if !text.len().is_multiple_of(unit.len()) || text != unit.repeat(text.len() / unit.len()) {
            out.extend(nodes[index..end].iter().cloned().map(MentionUnit::Node));
            index = end;
            continue;
        }
        let (mut pieces, mut filled) = (Vec::new(), 0);
        for run in stretch {
            let formats = run.without(&first.kind).formats;
            let mut rest = run.text.as_str();
            while !rest.is_empty() {
                let take = rest.len().min(unit.len() - filled);
                let (piece, tail) = rest.split_at(take);
                pieces.push(Node::Text(Run { text: piece.to_owned(), formats: formats.clone() }));
                rest = tail;
                filled += take;
                if filled == unit.len() {
                    let pieces = std::mem::take(&mut pieces);
                    out.push(match &mention {
                        Atomic::Mention(mention) => {
                            MentionUnit::Mention { mention: mention.clone(), pieces }
                        }
                        Atomic::Math(source) => {
                            MentionUnit::Math { source: source.clone(), pieces }
                        }
                    });
                    filled = 0;
                }
            }
        }
        index = end;
    }
    out
}

/// One admitted V6 inline HTML comment (`htmlCommentAnchorOf`).
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct HtmlCommentAnchor {
    pub(crate) id: String,
    /// 1 after the anchor run, 2 before it.
    pub(crate) placement: i64,
    pub(crate) text: String,
}
pub(crate) const HTML_COMMENT_ANCHOR_FORMAT: &str = "breditor/html-comment-anchor";
fn html_comment_anchor_of(literal: &Literal) -> Option<HtmlCommentAnchor> {
    if literal.properties.len() != 3 {
        return None;
    }
    let id = literal.property("breditor/comment-id")?.as_str()?;
    let placement = literal.property("breditor/comment-placement")?.as_i64()?;
    let text = literal.property("breditor/comment-text")?.as_str()?;
    let anchor = crate::rich_content::RichHtmlCommentAnchor::try_new(
        id,
        crate::rich_content::RichHtmlCommentPlacement::from_code(placement)?,
        text,
    )
    .ok()?;
    Some(HtmlCommentAnchor {
        id: anchor.id().to_owned(),
        placement: anchor.placement().code(),
        text: anchor.text().to_owned(),
    })
}
pub(crate) enum HtmlCommentUnit {
    Nodes(Vec<Node>),
    Comment { comment: HtmlCommentAnchor, runs: Vec<Node> },
}
pub(crate) fn has_html_comment_anchors(nodes: &[Node]) -> bool {
    nodes.iter().any(|node| node.as_run().is_some_and(|run| run.has(HTML_COMMENT_ANCHOR_FORMAT)))
}
/// `htmlCommentUnits`: plain nodes and inline comments; an inadmissible literal is removed
/// (`dropped`) and its text stays.
pub(crate) fn html_comment_units(
    nodes: &[Node],
    mut dropped: impl FnMut(),
) -> Vec<HtmlCommentUnit> {
    let mut out: Vec<HtmlCommentUnit> = Vec::new();
    let plain = |out: &mut Vec<HtmlCommentUnit>, node: Node| {
        if let Some(HtmlCommentUnit::Nodes(last)) = out.last_mut() {
            last.push(node);
        } else {
            out.push(HtmlCommentUnit::Nodes(vec![node]));
        }
    };
    let of = |node: &Node| {
        let literal = node.as_run()?.literal(HTML_COMMENT_ANCHOR_FORMAT)?;
        Some(html_comment_anchor_of(literal))
    };
    let strip = |node: &Node| match node {
        Node::Text(run) => Node::Text(run.without(HTML_COMMENT_ANCHOR_FORMAT)),
        Node::Element(_) => node.clone(),
    };
    let mut index = 0;
    while let Some(node) = nodes.get(index) {
        match of(node) {
            None => {
                plain(&mut out, node.clone());
                index += 1;
            }
            Some(None) => {
                dropped();
                plain(&mut out, strip(node));
                index += 1;
            }
            Some(Some(comment)) => {
                let mut runs = Vec::new();
                while let Some(next) = nodes.get(index) {
                    if of(next).flatten().as_ref() != Some(&comment) {
                        break;
                    }
                    runs.push(strip(next));
                    index += 1;
                }
                out.push(HtmlCommentUnit::Comment { comment, runs });
            }
        }
    }
    out
}

pub(crate) enum FootnoteUnit {
    Nodes(Vec<Node>),
    Footnote { footnote: Footnote, runs: Vec<Node> },
}
pub(crate) fn has_footnotes(nodes: &[Node]) -> bool {
    nodes.iter().any(|node| node.as_run().is_some_and(|run| run.has(FOOTNOTE_FORMAT)))
}
/// `footnoteUnits`: plain nodes and references; a literal outside the policy is removed (`dropped`).
pub(crate) fn footnote_units(nodes: &[Node], mut dropped: impl FnMut()) -> Vec<FootnoteUnit> {
    let mut out: Vec<FootnoteUnit> = Vec::new();
    let plain = |out: &mut Vec<FootnoteUnit>, node: Node| {
        if let Some(FootnoteUnit::Nodes(last)) = out.last_mut() {
            last.push(node);
        } else {
            out.push(FootnoteUnit::Nodes(vec![node]));
        }
    };
    let of = |node: &Node| {
        let literal = node.as_run()?.literal(FOOTNOTE_FORMAT)?;
        Some(footnote_of(literal))
    };
    let strip = |node: &Node| match node {
        Node::Text(run) => Node::Text(run.without(FOOTNOTE_FORMAT)),
        Node::Element(_) => node.clone(),
    };
    let mut index = 0;
    while let Some(node) = nodes.get(index) {
        match of(node) {
            None => {
                plain(&mut out, node.clone());
                index += 1;
            }
            Some(None) => {
                dropped();
                plain(&mut out, strip(node));
                index += 1;
            }
            Some(Some(footnote)) => {
                let mut runs = Vec::new();
                while let Some(next) = nodes.get(index) {
                    if of(next).flatten().as_ref() != Some(&footnote) {
                        break;
                    }
                    runs.push(strip(next));
                    index += 1;
                }
                out.push(FootnoteUnit::Footnote { footnote, runs });
            }
        }
    }
    out
}

pub(crate) enum RubyUnit {
    Nodes(Vec<Node>),
    Ruby { annotation: String, runs: Vec<Node> },
}
pub(crate) fn has_ruby(nodes: &[Node]) -> bool {
    nodes.iter().any(|node| node.as_run().is_some_and(|run| run.has(RUBY_FORMAT)))
}
/// `rubyUnits`: plain nodes (an inadmissible literal is kept) and groups of one equal annotation.
pub(crate) fn ruby_units(nodes: &[Node]) -> Vec<RubyUnit> {
    let annotation = |node: &Node| {
        node.as_run()?.literal(RUBY_FORMAT).and_then(ruby_annotation_of).map(str::to_owned)
    };
    let mut out: Vec<RubyUnit> = Vec::new();
    let mut index = 0;
    while let Some(node) = nodes.get(index) {
        let Some(value) = annotation(node) else {
            if let Some(RubyUnit::Nodes(last)) = out.last_mut() {
                last.push(node.clone());
            } else {
                out.push(RubyUnit::Nodes(vec![node.clone()]));
            }
            index += 1;
            continue;
        };
        let mut runs = Vec::new();
        while let Some(next) = nodes.get(index) {
            if annotation(next).as_ref() != Some(&value) {
                break;
            }
            if let Node::Text(run) = next {
                runs.push(Node::Text(run.without(RUBY_FORMAT)));
            }
            index += 1;
        }
        out.push(RubyUnit::Ruby { annotation: value, runs });
    }
    out
}

/// `explicitBulletMarker`: the default bullet cycle written only where browsers stop cycling.
pub(crate) fn explicit_bullet_marker(depth: usize) -> Option<&'static str> {
    (depth >= 3).then(|| ["disc", "circle", "square"][depth % 3])
}
pub(crate) fn is_list_container(kind: &str) -> bool {
    matches!(kind, "breditor/bullet-list" | "breditor/ordered-list" | "breditor/task-list")
}

/// `languageTagDirectionV1`: the inline `dir` a canonical text-language tag renders with.
pub(crate) fn language_direction(value: Option<&Value>) -> Option<&'static str> {
    let tag = value.and_then(Value::as_str).filter(|tag| text_language::is_canonical_tag(tag))?;
    let mut subtags = tag.split('-');
    let language = subtags.next()?;
    let mut next = subtags.next();
    if let Some(script) =
        next.filter(|s| s.len() == 4 && s.bytes().all(|b| b.is_ascii_alphabetic()))
    {
        next = subtags.next();
        if !(script.starts_with('Z') || script.starts_with("Qa")) {
            return Some(if RTL_SCRIPTS.contains(&script) {
                "rtl"
            } else if LTR_SCRIPTS.contains(&script) {
                "ltr"
            } else {
                "auto"
            });
        }
    }
    if let Some(region) = next
        && let Some((_, direction)) = REGION_DIRECTIONS
            .iter()
            .find(|(pair, _)| pair.split_once('-') == Some((language, region)))
    {
        return Some(direction);
    }
    Some(if RTL_LANGUAGES.contains(&language) {
        "rtl"
    } else if LTR_LANGUAGES.contains(&language) {
        "ltr"
    } else {
        "auto"
    })
}

const RTL_SCRIPTS: &[&str] = &[
    "Adlm", "Arab", "Aran", "Armi", "Avst", "Chrs", "Cprt", "Elym", "Gara", "Hatr", "Hebr", "Hung",
    "Khar", "Lydi", "Mand", "Mani", "Mend", "Merc", "Mero", "Narb", "Nbat", "Nkoo", "Orkh", "Ougr",
    "Palm", "Phli", "Phlp", "Phlv", "Phnx", "Prti", "Rohg", "Samr", "Sarb", "Sidt", "Sogd", "Sogo",
    "Syrc", "Syre", "Syrj", "Syrn", "Thaa", "Yezi",
];
const LTR_SCRIPTS: &[&str] = &[
    "Ahom", "Armn", "Bali", "Bamu", "Bass", "Batk", "Beng", "Bhks", "Bopo", "Brah", "Brai", "Bugi",
    "Buhd", "Cakm", "Cans", "Cari", "Cham", "Cher", "Copt", "Cyrl", "Cyrs", "Deva", "Diak", "Dogr",
    "Dsrt", "Dupl", "Egyp", "Elba", "Ethi", "Geok", "Geor", "Glag", "Gong", "Gonm", "Goth", "Gran",
    "Grek", "Gujr", "Guru", "Hanb", "Hang", "Hani", "Hano", "Hans", "Hant", "Hira", "Hluw", "Hmng",
    "Hmnp", "Hrkt", "Ital", "Jamo", "Java", "Jpan", "Kali", "Kana", "Kawi", "Khmr", "Khoj", "Kits",
    "Knda", "Kore", "Kthi", "Lana", "Laoo", "Latf", "Latg", "Latn", "Lepc", "Limb", "Lina", "Linb",
    "Lisu", "Lyci", "Mahj", "Maka", "Marc", "Medf", "Mlym", "Modi", "Mong", "Mroo", "Mtei", "Mult",
    "Mymr", "Nagm", "Nand", "Newa", "Nshu", "Ogam", "Olck", "Onao", "Orya", "Osge", "Osma", "Perm",
    "Phag", "Plrd", "Rjng", "Runr", "Saur", "Sgnw", "Shaw", "Shrd", "Sidd", "Sind", "Sinh", "Sora",
    "Soyo", "Sund", "Sunu", "Sylo", "Tagb", "Takr", "Tale", "Talu", "Taml", "Tang", "Tavt", "Tayo",
    "Telu", "Tfng", "Tglg", "Thai", "Tibt", "Tirh", "Tnsa", "Todr", "Toto", "Tutg", "Ugar", "Vaii",
    "Vith", "Wara", "Wcho", "Xpeo", "Xsux", "Yiii", "Zanb",
];
const RTL_LANGUAGES: &[&str] = &[
    "aao", "abh", "abv", "acm", "acq", "acw", "acx", "acy", "adf", "ae", "aeb", "aec", "afb",
    "aii", "ajp", "apc", "apd", "ar", "arb", "arc", "arq", "ars", "ary", "arz", "auz", "avl",
    "ayh", "ayl", "ayn", "ayp", "azb", "bal", "bqi", "ckb", "dv", "fa", "glk", "hbo", "he", "iw",
    "ji", "jpr", "jrb", "khw", "lki", "lrc", "mzn", "nqo", "ota", "pbu", "pes", "pnb", "prs", "ps",
    "sam", "sdh", "shu", "skr", "smp", "ssh", "syr", "ur", "uzs", "yi",
];
const LTR_LANGUAGES: &[&str] = &[
    "aa", "ab", "ady", "af", "ak", "am", "an", "as", "ast", "av", "awa", "ay", "ba", "be", "bg",
    "bh", "bho", "bi", "bn", "bo", "br", "brx", "bs", "ca", "ce", "ceb", "ch", "chm", "chr", "cmn",
    "co", "cr", "cs", "csb", "cu", "cv", "cy", "da", "de", "doi", "dsb", "dz", "ee", "el", "en",
    "eo", "es", "et", "eu", "fi", "fil", "fj", "fo", "fr", "frr", "fur", "fy", "ga", "gaa", "gan",
    "gd", "gl", "gn", "gsw", "gu", "gv", "hak", "haw", "hi", "hmn", "ho", "hr", "hsb", "hsn", "ht",
    "hu", "hy", "hz", "ia", "id", "ie", "ig", "ii", "ik", "in", "io", "is", "it", "iu", "ja",
    "jam", "jv", "jw", "ka", "kab", "kbd", "kea", "kg", "ki", "kj", "kl", "km", "kn", "ko", "kok",
    "kr", "krc", "kv", "kw", "la", "lb", "lg", "li", "lij", "lmo", "ln", "lo", "lt", "lu", "lv",
    "mag", "mai", "mdf", "mg", "mh", "mhr", "mi", "mk", "ml", "mn", "mni", "mo", "mr", "mt", "mwr",
    "my", "myv", "na", "nan", "nap", "nb", "nd", "nds", "ne", "ng", "nl", "nn", "no", "nr", "nso",
    "nv", "ny", "oc", "oj", "om", "or", "os", "pap", "pi", "pl", "pt", "qu", "raj", "rm", "rn",
    "ro", "rom", "ru", "rup", "rw", "sa", "sah", "sat", "sc", "scn", "sco", "se", "sg", "sh", "si",
    "sk", "sl", "sm", "sma", "smj", "smn", "sms", "sn", "so", "sq", "sr", "srn", "ss", "st", "su",
    "sv", "sw", "syl", "ta", "te", "tet", "tg", "th", "ti", "tk", "tl", "tn", "to", "tpi", "tr",
    "ts", "tsn", "tt", "tw", "ty", "tyv", "udm", "uk", "ve", "vec", "vi", "vo", "wa", "wo", "wuu",
    "xh", "yo", "yue", "za", "zgh", "zh", "zu",
];
const REGION_DIRECTIONS: &[(&str, &str)] = &[
    ("az-AZ", "ltr"),
    ("az-IQ", "rtl"),
    ("az-IR", "rtl"),
    ("kk-CN", "rtl"),
    ("kk-KZ", "ltr"),
    ("ku-TR", "ltr"),
    ("ky-CN", "rtl"),
    ("ky-KG", "ltr"),
    ("pa-IN", "ltr"),
    ("pa-PK", "rtl"),
    ("sd-IN", "ltr"),
    ("sd-PK", "rtl"),
    ("tg-PK", "rtl"),
    ("tk-AF", "rtl"),
    ("tk-IR", "rtl"),
    ("ug-CN", "rtl"),
    ("ug-KZ", "ltr"),
    ("uz-AF", "rtl"),
    ("uz-UZ", "ltr"),
];
