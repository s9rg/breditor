//! The inline parser the TypeScript Markdown exporter verifies its output with: a port of
//! `markdown-it` 15.0.3 `parseInline` with `html: false`, `linkify: false` and
//! `typographer: false` (rules `text`, `newline`, `escape`, `backticks`, `strikethrough`,
//! `emphasis`, `link`, `image`, `autolink`, `entity`; post-processing `balance_pairs`,
//! `strikethrough`, `emphasis`, `fragments_join`; core `normalize` and `text_join`), plus the
//! `mdurl` 2.1.0 and `punycode.js` 2.3.1 pieces its link normalization uses.
//!
//! Only the exporter's own emitted inline Markdown is parsed here. Two branches that this input
//! cannot reach are simplified and documented where they occur: named character references
//! (every `&` the exporter writes is escaped or inside a code span or URL) and the `toASCII`
//! conversion of non-ASCII host names (every link target is an ASCII canonical URL).
use super::{model::is_js_trim_space, punctuation::is_unicode_punctuation};
use std::{collections::HashMap, fmt::Write as _};

const MAX_NESTING: usize = 100;

/// One token of the verified inline stream, as `inlineRoundTrips` reads it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum InlineToken {
    /// `strong_open`, `em_open`, `s_open` or `link_open` (`"strong"`, `"em"`, `"s"`, `"link"`).
    Open(&'static str),
    /// The matching close token.
    Close(&'static str),
    Text(String),
    Code(String),
    Hardbreak,
    /// Any other token (`softbreak`, `image`): the spelling does not round-trip.
    Other,
}

/// `md.parseInline(source).children` with `text_join` applied.
pub(crate) fn parse_inline(source: &str) -> Vec<InlineToken> {
    parse_tokens(source)
        .into_iter()
        .map(|token| match token.ty {
            Ty::Text | Ty::TextSpecial => InlineToken::Text(token.content),
            Ty::CodeInline => InlineToken::Code(token.content),
            Ty::Hardbreak => InlineToken::Hardbreak,
            Ty::LinkOpen => InlineToken::Open("link"),
            Ty::LinkClose => InlineToken::Close("link"),
            Ty::StrongOpen => InlineToken::Open("strong"),
            Ty::StrongClose => InlineToken::Close("strong"),
            Ty::EmOpen => InlineToken::Open("em"),
            Ty::EmClose => InlineToken::Close("em"),
            Ty::SOpen => InlineToken::Open("s"),
            Ty::SClose => InlineToken::Close("s"),
            Ty::Softbreak | Ty::Image => InlineToken::Other,
        })
        .collect()
}

/// Whether `<href>` parses as exactly one link to `href` whose text is exactly `href`.
pub(crate) fn autolink_round_trips(href: &str) -> bool {
    let tokens = parse_tokens(&format!("<{href}>"));
    matches!(
        tokens.as_slice(),
        [open, text, close]
            if open.ty == Ty::LinkOpen
                && open.href == href
                && matches!(text.ty, Ty::Text | Ty::TextSpecial)
                && text.content == href
                && close.ty == Ty::LinkClose
    )
}

/// `imageRoundTrips`: whether `markdown` parses as exactly one image with source `src` whose
/// label is plain text equal to `alt`, wrapped in exactly one link to `href` when one is given.
pub(crate) fn image_round_trips(markdown: &str, src: &str, alt: &str, href: Option<&str>) -> bool {
    let tokens = parse_tokens(markdown);
    let image = match (href, tokens.as_slice()) {
        (Some(href), [open, image, close])
            if open.ty == Ty::LinkOpen && open.href == href && close.ty == Ty::LinkClose =>
        {
            image
        }
        (None, [image]) => image,
        _ => return false,
    };
    image.ty == Ty::Image
        && image.href == src
        && image.children.iter().all(|token| token.ty == Ty::Text)
        && image.children.iter().map(|token| token.content.as_str()).collect::<String>() == alt
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Ty {
    Text,
    TextSpecial,
    CodeInline,
    Hardbreak,
    Softbreak,
    LinkOpen,
    LinkClose,
    Image,
    StrongOpen,
    StrongClose,
    EmOpen,
    EmClose,
    SOpen,
    SClose,
}

#[derive(Clone, Debug)]
struct Token {
    ty: Ty,
    content: String,
    /// The `href` attribute of a `link_open` token, or the `src` attribute of an `image` token.
    href: String,
    /// The label tokens of an `image` token (`ParserInline.parse` of its label; core `text_join`
    /// applies `join_alt` to them).
    children: Vec<Token>,
}

#[derive(Clone, Copy, Debug)]
struct Delimiter {
    marker: char,
    length: usize,
    token: usize,
    end: Option<usize>,
    open: bool,
    close: bool,
}

struct State {
    src: Vec<char>,
    pos: usize,
    pos_max: usize,
    level: usize,
    pending: String,
    cache: HashMap<usize, usize>,
    backticks: HashMap<usize, usize>,
    backticks_scanned: bool,
    delimiters: Vec<Delimiter>,
    /// Enclosing delimiter lists and the meta slot of the open token that started each nested one.
    previous: Vec<(Vec<Delimiter>, usize)>,
    tokens: Vec<Token>,
    /// Delimiter lists of every nested (link) token, in open order (`tokens_meta`).
    meta: Vec<Vec<Delimiter>>,
}

fn parse_tokens(source: &str) -> Vec<Token> {
    // Core `normalize`: CRLF/CR to LF and U+0000 to U+FFFD.
    let normalized = source.replace("\r\n", "\n").replace('\r', "\n").replace('\0', "\u{FFFD}");
    let mut tokens = parse_with(normalized.chars().collect());
    // Core `text_join`, including `join_alt` over each token's children (an image label).
    for token in &mut tokens {
        if token.ty == Ty::TextSpecial {
            token.ty = Ty::Text;
        }
        for child in &mut token.children {
            if child.ty == Ty::TextSpecial {
                child.ty = Ty::Text;
            }
        }
        join_text(&mut token.children);
    }
    join_text(&mut tokens);
    tokens
}

/// `ParserInline.parse`: tokenize, then the post-processing rules.
fn parse_with(src: Vec<char>) -> Vec<Token> {
    let pos_max = src.len();
    let mut state = State {
        src,
        pos: 0,
        pos_max,
        level: 0,
        pending: String::new(),
        cache: HashMap::new(),
        backticks: HashMap::new(),
        backticks_scanned: false,
        delimiters: Vec::new(),
        previous: Vec::new(),
        tokens: Vec::new(),
        meta: Vec::new(),
    };
    state.tokenize();
    let mut lists = vec![std::mem::take(&mut state.delimiters)];
    lists.append(&mut state.meta);
    for list in &mut lists {
        balance_pairs(list);
    }
    for list in &lists {
        strikethrough_post_process(&mut state.tokens, list);
    }
    for list in &lists {
        emphasis_post_process(&mut state.tokens, list);
    }
    join_text(&mut state.tokens);
    state.tokens
}

/// `fragments_join`/`text_join`: adjacent `text` tokens merge.
fn join_text(tokens: &mut Vec<Token>) {
    let mut out: Vec<Token> = Vec::with_capacity(tokens.len());
    for token in tokens.drain(..) {
        match out.last_mut() {
            Some(last) if last.ty == Ty::Text && token.ty == Ty::Text => {
                last.content.push_str(&token.content);
            }
            _ => out.push(token),
        }
    }
    *tokens = out;
}

const fn is_terminator(c: char) -> bool {
    matches!(
        c,
        '\n' | '!'
            | '#'
            | '$'
            | '%'
            | '&'
            | '*'
            | '+'
            | '-'
            | ':'
            | '<'
            | '='
            | '>'
            | '@'
            | '['
            | '\\'
            | ']'
            | '^'
            | '_'
            | '`'
            | '{'
            | '}'
            | '~'
    )
}
const fn is_space(c: char) -> bool {
    matches!(c, '\t' | ' ')
}
/// `isWhiteSpace`: Unicode `Zs` plus tab, LF, VT, FF and CR.
const fn is_white_space(c: char) -> bool {
    matches!(
        c,
        '\u{2000}'
            ..='\u{200A}'
                | '\t'
                | '\n'
                | '\u{0B}'
                | '\u{0C}'
                | '\r'
                | ' '
                | '\u{A0}'
                | '\u{1680}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
    )
}
const fn is_md_ascii_punct(c: char) -> bool {
    matches!(c, '!'..='/' | ':'..='@' | '['..='`' | '{'..='~')
}
/// Characters a backslash escapes (the rest keep their backslash).
const fn is_escapable(c: char) -> bool {
    matches!(
        c,
        '\\' | '!'
            | '"'
            | '#'
            | '$'
            | '%'
            | '&'
            | '\''
            | '('
            | ')'
            | '*'
            | '+'
            | ','
            | '.'
            | '/'
            | ':'
            | ';'
            | '<'
            | '='
            | '>'
            | '?'
            | '@'
            | '['
            | ']'
            | '^'
            | '_'
            | '`'
            | '{'
            | '|'
            | '}'
            | '~'
            | '-'
    )
}

struct Scanned {
    can_open: bool,
    can_close: bool,
    length: usize,
}

impl State {
    fn at(&self, index: usize) -> Option<char> {
        self.src.get(index).copied()
    }
    fn slice(&self, from: usize, to: usize) -> String {
        self.src.get(from..to).map(|chars| chars.iter().collect()).unwrap_or_default()
    }
    fn push_pending(&mut self) {
        let content = std::mem::take(&mut self.pending);
        self.tokens.push(Token {
            ty: Ty::Text,
            content,
            href: String::new(),
            children: Vec::new(),
        });
    }
    fn push(&mut self, ty: Ty, nesting: i8, content: String) -> usize {
        if !self.pending.is_empty() {
            self.push_pending();
        }
        if nesting < 0 {
            self.level = self.level.saturating_sub(1);
            if let Some((outer, slot)) = self.previous.pop() {
                let inner = std::mem::replace(&mut self.delimiters, outer);
                if let Some(list) = self.meta.get_mut(slot) {
                    *list = inner;
                }
            }
        }
        if nesting > 0 {
            self.level += 1;
            let slot = self.meta.len();
            self.meta.push(Vec::new());
            self.previous.push((std::mem::take(&mut self.delimiters), slot));
        }
        self.tokens.push(Token { ty, content, href: String::new(), children: Vec::new() });
        self.tokens.len() - 1
    }

    fn rule(&mut self, index: usize, silent: bool) -> bool {
        match index {
            0 => self.text(silent),
            1 => self.newline(silent),
            2 => self.escape(silent),
            3 => self.backtick(silent),
            4 => self.strikethrough(silent),
            5 => self.emphasis(silent),
            6 => self.link(silent),
            7 => self.image(silent),
            8 => self.autolink(silent),
            9 => self.entity(silent),
            _ => false,
        }
    }
    const RULES: usize = 10;

    fn tokenize(&mut self) {
        let end = self.pos_max;
        while self.pos < end {
            let mut ok = false;
            if self.level < MAX_NESTING {
                for index in 0..Self::RULES {
                    if self.rule(index, false) {
                        ok = true;
                        break;
                    }
                }
            }
            if ok {
                if self.pos >= end {
                    break;
                }
                continue;
            }
            if let Some(c) = self.at(self.pos) {
                self.pending.push(c);
            }
            self.pos += 1;
        }
        if !self.pending.is_empty() {
            self.push_pending();
        }
    }
    fn skip_token(&mut self) {
        let pos = self.pos;
        if let Some(&cached) = self.cache.get(&pos) {
            self.pos = cached;
            return;
        }
        let mut ok = false;
        if self.level < MAX_NESTING {
            for index in 0..Self::RULES {
                self.level += 1;
                ok = self.rule(index, true);
                self.level -= 1;
                if ok {
                    break;
                }
            }
        } else {
            self.pos = self.pos_max;
        }
        if !ok {
            self.pos += 1;
        }
        self.cache.insert(pos, self.pos);
    }

    fn text(&mut self, silent: bool) -> bool {
        let mut pos = self.pos;
        while pos < self.pos_max && self.at(pos).is_some_and(|c| !is_terminator(c)) {
            pos += 1;
        }
        if pos == self.pos {
            return false;
        }
        if !silent {
            let text = self.slice(self.pos, pos);
            self.pending.push_str(&text);
        }
        self.pos = pos;
        true
    }
    fn newline(&mut self, silent: bool) -> bool {
        let mut pos = self.pos;
        if self.at(pos) != Some('\n') {
            return false;
        }
        if !silent {
            if self.pending.ends_with(' ') {
                if self.pending.ends_with("  ") {
                    let kept = self.pending.trim_end_matches(' ').len();
                    self.pending.truncate(kept);
                    self.push(Ty::Hardbreak, 0, String::new());
                } else {
                    self.pending.pop();
                    self.push(Ty::Softbreak, 0, String::new());
                }
            } else {
                self.push(Ty::Softbreak, 0, String::new());
            }
        }
        pos += 1;
        while pos < self.pos_max && self.at(pos).is_some_and(is_space) {
            pos += 1;
        }
        self.pos = pos;
        true
    }
    fn escape(&mut self, silent: bool) -> bool {
        let mut pos = self.pos;
        if self.at(pos) != Some('\\') {
            return false;
        }
        pos += 1;
        if pos >= self.pos_max {
            return false;
        }
        let Some(c) = self.at(pos) else { return false };
        if c == '\n' {
            if !silent {
                self.push(Ty::Hardbreak, 0, String::new());
            }
            pos += 1;
            while pos < self.pos_max && self.at(pos).is_some_and(is_space) {
                pos += 1;
            }
            self.pos = pos;
            return true;
        }
        if c == ' ' {
            if !silent {
                self.push(Ty::TextSpecial, 0, "\\".to_owned());
            }
            self.pos = pos;
            return true;
        }
        if !silent {
            let content = if is_escapable(c) { c.to_string() } else { format!("\\{c}") };
            self.push(Ty::TextSpecial, 0, content);
        }
        self.pos = pos + 1;
        true
    }
    fn backtick(&mut self, silent: bool) -> bool {
        let start = self.pos;
        if self.at(start) != Some('`') {
            return false;
        }
        let max = self.pos_max;
        let mut pos = start + 1;
        while pos < max && self.at(pos) == Some('`') {
            pos += 1;
        }
        let opener = pos - start;
        if !self.backticks_scanned {
            let mut runs = HashMap::new();
            let mut index = 0;
            while index < self.src.len() {
                if self.src.get(index) == Some(&'`') {
                    let run_start = index;
                    while self.src.get(index) == Some(&'`') {
                        index += 1;
                    }
                    runs.insert(index - run_start, run_start);
                } else {
                    index += 1;
                }
            }
            self.backticks = runs;
            self.backticks_scanned = true;
        }
        if self.backticks.get(&opener).is_some_and(|last| *last >= pos) {
            let mut match_end = pos;
            while let Some(match_start) =
                (match_end..self.src.len()).find(|&i| self.src.get(i) == Some(&'`'))
            {
                if match_start >= max {
                    break;
                }
                match_end = match_start + 1;
                while self.at(match_end) == Some('`') {
                    match_end += 1;
                }
                if match_end > max {
                    break;
                }
                if match_end - match_start == opener {
                    if !silent {
                        let mut content = self.slice(pos, match_start).replace('\n', " ");
                        if content.starts_with(' ')
                            && content.ends_with(' ')
                            && content.contains(|c| c != ' ')
                        {
                            content = content[1..content.len() - 1].to_string();
                        }
                        self.push(Ty::CodeInline, 0, content);
                    }
                    self.pos = match_end;
                    return true;
                }
            }
        }
        if !silent {
            self.pending.push_str(&"`".repeat(opener));
        }
        self.pos = pos;
        true
    }
    fn scan_delims(&self, start: usize, can_split_word: bool) -> Scanned {
        let max = self.pos_max;
        let marker = self.at(start);
        let last = if start == 0 { ' ' } else { self.at(start - 1).unwrap_or(' ') };
        let mut pos = start;
        while pos < max && self.at(pos) == marker {
            pos += 1;
        }
        let next = if pos < max { self.at(pos).unwrap_or(' ') } else { ' ' };
        let last_punct = is_md_ascii_punct(last) || is_unicode_punctuation(last);
        let next_punct = is_md_ascii_punct(next) || is_unicode_punctuation(next);
        let last_white = is_white_space(last);
        let next_white = is_white_space(next);
        let left = !next_white && (!next_punct || last_white || last_punct);
        let right = !last_white && (!last_punct || next_white || next_punct);
        Scanned {
            can_open: left && (can_split_word || !right || last_punct),
            can_close: right && (can_split_word || !left || next_punct),
            length: pos - start,
        }
    }
    fn strikethrough(&mut self, silent: bool) -> bool {
        if silent || self.at(self.pos) != Some('~') {
            return false;
        }
        let scanned = self.scan_delims(self.pos, true);
        let mut length = scanned.length;
        if length < 2 {
            return false;
        }
        if length % 2 == 1 {
            self.push(Ty::Text, 0, "~".to_owned());
            length -= 1;
        }
        for _ in (0..length).step_by(2) {
            let token = self.push(Ty::Text, 0, "~~".to_owned());
            self.delimiters.push(Delimiter {
                marker: '~',
                length: 0,
                token,
                end: None,
                open: scanned.can_open,
                close: scanned.can_close,
            });
        }
        self.pos += scanned.length;
        true
    }
    fn emphasis(&mut self, silent: bool) -> bool {
        let Some(marker @ ('_' | '*')) = self.at(self.pos) else { return false };
        if silent {
            return false;
        }
        let scanned = self.scan_delims(self.pos, marker == '*');
        for _ in 0..scanned.length {
            let token = self.push(Ty::Text, 0, marker.to_string());
            self.delimiters.push(Delimiter {
                marker,
                length: scanned.length,
                token,
                end: None,
                open: scanned.can_open,
                close: scanned.can_close,
            });
        }
        self.pos += scanned.length;
        true
    }
    /// `parseLinkLabel`: the position of the label's closing `]`.
    fn link_label(&mut self, start: usize, disable_nested: bool) -> Option<usize> {
        let max = self.pos_max;
        let old = self.pos;
        self.pos = start + 1;
        let mut level = 1;
        let mut found = false;
        while self.pos < max {
            let marker = self.at(self.pos);
            if marker == Some(']') {
                level -= 1;
                if level == 0 {
                    found = true;
                    break;
                }
            }
            let previous = self.pos;
            self.skip_token();
            if marker == Some('[') {
                if previous + 1 == self.pos {
                    level += 1;
                } else if disable_nested {
                    self.pos = old;
                    return None;
                }
            }
        }
        let end = found.then_some(self.pos);
        self.pos = old;
        end
    }
    /// `parseLinkDestination`: the end position and the raw destination.
    fn link_destination(&self, start: usize, max: usize) -> Option<(usize, String)> {
        let mut pos = start;
        if self.at(pos) == Some('<') {
            pos += 1;
            while pos < max {
                match self.at(pos) {
                    Some('\n' | '<') => return None,
                    Some('>') => return Some((pos + 1, self.slice(start + 1, pos))),
                    Some('\\') if pos + 1 < max => pos += 2,
                    _ => pos += 1,
                }
            }
            return None;
        }
        let mut level = 0;
        while pos < max {
            let Some(c) = self.at(pos) else { break };
            if c <= ' ' || c == '\u{7F}' {
                break;
            }
            if c == '\\' && pos + 1 < max {
                pos += if self.at(pos + 1) == Some(' ') { 1 } else { 2 };
                continue;
            }
            if c == '(' {
                level += 1;
                if level > 32 {
                    return None;
                }
            }
            if c == ')' {
                if level == 0 {
                    break;
                }
                level -= 1;
            }
            pos += 1;
        }
        if start == pos || level != 0 {
            return None;
        }
        Some((pos, self.slice(start, pos)))
    }
    /// `parseLinkTitle`: the end position of a complete title.
    fn link_title(&self, start: usize, max: usize) -> Option<usize> {
        let mut pos = start;
        if pos >= max {
            return None;
        }
        let marker = match self.at(pos) {
            Some('"') => '"',
            Some('\'') => '\'',
            Some('(') => ')',
            _ => return None,
        };
        pos += 1;
        while pos < max {
            let c = self.at(pos);
            if c == Some(marker) {
                return Some(pos + 1);
            } else if c == Some('(') && marker == ')' {
                return None;
            } else if c == Some('\\') && pos + 1 < max {
                pos += 1;
            }
            pos += 1;
        }
        None
    }
    fn skip_link_space(&self, mut pos: usize, max: usize) -> usize {
        while pos < max && self.at(pos).is_some_and(|c| is_space(c) || c == '\n') {
            pos += 1;
        }
        pos
    }
    /// The inline `(destination "title")` part; `Some(end)` past its `)`. A destination that
    /// fails `validateLink` is skipped as if absent, exactly as markdown-it does; an image also
    /// reads a title after an unparsable destination, a link does not.
    fn link_tail(&self, mut pos: usize, max: usize, image: bool) -> Option<usize> {
        pos = self.skip_link_space(pos + 1, max);
        if pos >= max {
            return None;
        }
        let destination = self.link_destination(pos, self.pos_max);
        if let Some((end, destination)) = &destination
            && validate_link(destination)
        {
            pos = *end;
        }
        if destination.is_some() || image {
            let start = pos;
            pos = self.skip_link_space(pos, max);
            if let Some(end) = self.link_title(pos, self.pos_max)
                && pos < max
                && start != pos
            {
                pos = self.skip_link_space(end, max);
            }
        }
        (pos < max && self.at(pos) == Some(')')).then_some(pos + 1)
    }
    /// The `href` (or image `src`) markdown-it records for the `(destination …)` tail opening at
    /// `open`: `normalizeLink(unescapeAll(destination))` when it passes `validateLink`, else empty.
    /// A destination holding a character reference (`&…;`) records no href at all, so it never
    /// matches an expected target: markdown-it would decode a known one (named references are
    /// not ported), and such a target then has no exact Markdown spelling either way.
    fn link_href(&self, open: usize, max: usize) -> String {
        let pos = self.skip_link_space(open + 1, max);
        let Some((_, raw)) = self.link_destination(pos, self.pos_max).filter(|_| pos < max) else {
            return String::new();
        };
        let Some(unescaped) = unescape_destination(&raw) else { return "\0".into() };
        let href = normalize_link(&unescaped);
        if validate_link(&href) { href } else { String::new() }
    }
    fn link(&mut self, silent: bool) -> bool {
        if self.at(self.pos) != Some('[') {
            return false;
        }
        let max = self.pos_max;
        let label_start = self.pos + 1;
        let Some(label_end) = self.link_label(self.pos, true) else { return false };
        let pos = label_end + 1;
        // Without a `(`…`)` tail it would be a reference link; parseInline has no references.
        if !(pos < max && self.at(pos) == Some('(')) {
            return false;
        }
        let href = self.link_href(pos, max);
        let Some(pos) = self.link_tail(pos, max, false) else { return false };
        if !silent {
            self.pos = label_start;
            self.pos_max = label_end;
            let open = self.push(Ty::LinkOpen, 1, String::new());
            if let Some(token) = self.tokens.get_mut(open) {
                token.href = href;
            }
            self.tokenize();
            self.push(Ty::LinkClose, -1, String::new());
        }
        self.pos = pos;
        self.pos_max = max;
        true
    }
    fn image(&mut self, silent: bool) -> bool {
        if self.at(self.pos) != Some('!') || self.at(self.pos + 1) != Some('[') {
            return false;
        }
        let max = self.pos_max;
        let Some(label_end) = self.link_label(self.pos + 1, false) else { return false };
        let pos = label_end + 1;
        if !(pos < max && self.at(pos) == Some('(')) {
            return false;
        }
        let Some(end) = self.link_tail(pos, max, true) else { return false };
        if !silent {
            let src = self.link_href(pos, max);
            let children = parse_with(self.src[self.pos + 2..label_end].to_vec());
            let image = self.push(Ty::Image, 0, String::new());
            if let Some(token) = self.tokens.get_mut(image) {
                token.href = src;
                token.children = children;
            }
        }
        let pos = end;
        self.pos = pos;
        self.pos_max = max;
        true
    }
    fn autolink(&mut self, silent: bool) -> bool {
        let start = self.pos;
        if self.at(start) != Some('<') {
            return false;
        }
        let mut pos = start;
        loop {
            pos += 1;
            if pos >= self.pos_max {
                return false;
            }
            match self.at(pos) {
                Some('<') => return false,
                Some('>') => break,
                _ => {}
            }
        }
        let url = self.slice(start + 1, pos);
        let href = if is_autolink_url(&url) {
            normalize_link(&url)
        } else if is_email(&url) {
            normalize_link(&format!("mailto:{url}"))
        } else {
            return false;
        };
        if !validate_link(&href) {
            return false;
        }
        if !silent {
            let open = self.push(Ty::LinkOpen, 1, String::new());
            if let Some(token) = self.tokens.get_mut(open) {
                token.href = href;
            }
            self.push(Ty::Text, 0, normalize_link_text(&url));
            self.push(Ty::LinkClose, -1, String::new());
        }
        self.pos = pos + 1;
        true
    }
    /// Numeric character references. Named references (`&amp;`) need the HTML entity table; the
    /// exporter never writes an unescaped `&` outside code spans and URLs, so they are kept as text.
    fn entity(&mut self, silent: bool) -> bool {
        let pos = self.pos;
        if self.at(pos) != Some('&') || pos + 1 >= self.pos_max || self.at(pos + 1) != Some('#') {
            return false;
        }
        let rest: Vec<char> =
            self.src.get(pos + 2..).unwrap_or_default().iter().copied().take(9).collect();
        let (hex, digits) = match rest.first() {
            Some('x' | 'X') => {
                (true, rest.iter().skip(1).take_while(|c| c.is_ascii_hexdigit()).count())
            }
            _ => (false, rest.iter().take_while(|c| c.is_ascii_digit()).count()),
        };
        let skip = usize::from(hex);
        let valid_length = if hex { (1..=6).contains(&digits) } else { (1..=7).contains(&digits) };
        if !valid_length || rest.get(skip + digits) != Some(&';') {
            return false;
        }
        if !silent {
            let text: String = rest.iter().skip(skip).take(digits).collect();
            let code = u32::from_str_radix(&text, if hex { 16 } else { 10 }).unwrap_or(0xFFFD);
            let decoded = if is_valid_entity_code(code) { char::from_u32(code) } else { None };
            self.push(Ty::TextSpecial, 0, decoded.unwrap_or('\u{FFFD}').to_string());
        }
        self.pos += 2 + skip + digits + 1;
        true
    }
}

const fn is_valid_entity_code(c: u32) -> bool {
    !(matches!(c, 0xD800..=0xDFFF | 0xFDD0..=0xFDEF | 0..=8 | 11 | 14..=31 | 127..=159)
        || c & 0xFFFF == 0xFFFF
        || c & 0xFFFF == 0xFFFE
        || c > 0x0010_FFFF)
}

/// `balance_pairs` (`processDelimiters`): match emphasis and strikethrough openers to closers.
fn balance_pairs(delimiters: &mut [Delimiter]) {
    let max = delimiters.len();
    if max == 0 {
        return;
    }
    let mut openers_bottom: HashMap<char, [isize; 6]> = HashMap::new();
    let mut header = 0usize;
    let mut last_token: Option<usize> = None;
    let mut jumps: Vec<usize> = Vec::with_capacity(max);
    for closer_index in 0..max {
        jumps.push(0);
        let closer = delimiters[closer_index];
        if delimiters[header].marker != closer.marker
            || last_token.map(|token| token + 1) != Some(closer.token)
        {
            header = closer_index;
        }
        last_token = Some(closer.token);
        if !closer.close {
            continue;
        }
        let slot = (if closer.open { 3 } else { 0 }) + closer.length % 3;
        let bottom = openers_bottom.entry(closer.marker).or_insert([-1; 6]);
        let min_opener = bottom[slot];
        #[allow(clippy::cast_possible_wrap)]
        let mut opener_index = header as isize - jumps[header] as isize - 1;
        let mut new_min = opener_index;
        let mut matched = false;
        while opener_index > min_opener {
            #[allow(clippy::cast_sign_loss)]
            let index = opener_index as usize;
            let opener = delimiters[index];
            if opener.marker == closer.marker && opener.open && opener.end.is_none() {
                let odd = (opener.close || closer.open)
                    && (opener.length + closer.length).is_multiple_of(3)
                    && !(opener.length.is_multiple_of(3) && closer.length.is_multiple_of(3));
                if !odd {
                    let last_jump = if index > 0 && !delimiters[index - 1].open {
                        jumps[index - 1] + 1
                    } else {
                        0
                    };
                    jumps[closer_index] = closer_index - index + last_jump;
                    jumps[index] = last_jump;
                    delimiters[closer_index].open = false;
                    delimiters[index].end = Some(closer_index);
                    delimiters[index].close = false;
                    new_min = -1;
                    last_token = None;
                    matched = true;
                    break;
                }
            }
            #[allow(clippy::cast_possible_wrap)]
            {
                opener_index -= jumps[index] as isize + 1;
            }
        }
        if !matched && new_min != -1 {
            let closer = delimiters[closer_index];
            let slot = (if closer.open { 3 } else { 0 }) + closer.length % 3;
            if let Some(bottom) = openers_bottom.get_mut(&closer.marker) {
                bottom[slot] = new_min;
            }
        }
    }
}

fn set(tokens: &mut [Token], index: usize, ty: Ty) {
    if let Some(token) = tokens.get_mut(index) {
        token.ty = ty;
        token.content.clear();
    }
}

fn strikethrough_post_process(tokens: &mut [Token], delimiters: &[Delimiter]) {
    let mut lone = Vec::new();
    for start in delimiters {
        if start.marker != '~' {
            continue;
        }
        let Some(end) = start.end.and_then(|end| delimiters.get(end)) else { continue };
        set(tokens, start.token, Ty::SOpen);
        set(tokens, end.token, Ty::SClose);
        if let Some(previous) = end.token.checked_sub(1)
            && tokens
                .get(previous)
                .is_some_and(|token| token.ty == Ty::Text && token.content == "~")
        {
            lone.push(previous);
        }
    }
    while let Some(i) = lone.pop() {
        let mut j = i + 1;
        while tokens.get(j).is_some_and(|token| token.ty == Ty::SClose) {
            j += 1;
        }
        j -= 1;
        if i != j {
            tokens.swap(i, j);
        }
    }
}

fn emphasis_post_process(tokens: &mut [Token], delimiters: &[Delimiter]) {
    let mut i = delimiters.len();
    while i > 0 {
        i -= 1;
        let start = delimiters[i];
        if start.marker != '_' && start.marker != '*' {
            continue;
        }
        let Some(end_index) = start.end else { continue };
        let end = delimiters[end_index];
        let strong = i > 0
            && delimiters[i - 1].end == Some(end_index + 1)
            && delimiters[i - 1].marker == start.marker
            && delimiters[i - 1].token + 1 == start.token
            && delimiters.get(end_index + 1).is_some_and(|after| after.token == end.token + 1);
        set(tokens, start.token, if strong { Ty::StrongOpen } else { Ty::EmOpen });
        set(tokens, end.token, if strong { Ty::StrongClose } else { Ty::EmClose });
        if strong {
            for index in [delimiters[i - 1].token, delimiters[end_index + 1].token] {
                if let Some(token) = tokens.get_mut(index) {
                    token.content.clear();
                }
            }
            i -= 1;
        }
    }
}

/// `validateLink`: no `javascript:`, `vbscript:`, `file:` or non-image `data:` target.
/// `unescapeAll` for a link destination: backslash escapes of ASCII punctuation are removed.
/// `None` when the destination contains a character reference, which this port does not decode.
fn unescape_destination(raw: &str) -> Option<String> {
    let chars: Vec<char> = raw.chars().collect();
    let mut out = String::with_capacity(raw.len());
    let mut index = 0;
    while index < chars.len() {
        let c = chars[index];
        if c == '\\' && chars.get(index + 1).is_some_and(|&next| is_md_ascii_punct(next)) {
            out.push(chars[index + 1]);
            index += 2;
            continue;
        }
        if c == '&' && is_reference(&chars[index + 1..]) {
            return None;
        }
        out.push(c);
        index += 1;
    }
    Some(out)
}
/// Whether text after `&` has the shape of a character reference (`#123;`, `#x1F;`, `name;`).
fn is_reference(rest: &[char]) -> bool {
    let Some(end) = rest.iter().take(33).position(|&c| c == ';') else { return false };
    let body = &rest[..end];
    match body {
        ['#', 'x' | 'X', digits @ ..] => {
            (1..=6).contains(&digits.len()) && digits.iter().all(char::is_ascii_hexdigit)
        }
        ['#', digits @ ..] => {
            (1..=7).contains(&digits.len()) && digits.iter().all(char::is_ascii_digit)
        }
        // markdown-it's named form: a letter, then 1–31 letters or digits.
        [first, rest @ ..] => {
            (1..=31).contains(&rest.len())
                && first.is_ascii_alphabetic()
                && rest.iter().all(char::is_ascii_alphanumeric)
        }
        [] => false,
    }
}
fn validate_link(url: &str) -> bool {
    let lower = url.trim_matches(is_js_trim_space).to_lowercase();
    let bad = ["vbscript:", "javascript:", "file:", "data:"]
        .iter()
        .any(|scheme| lower.starts_with(scheme));
    !bad || ["data:image/gif;", "data:image/png;", "data:image/jpeg;", "data:image/webp;"]
        .iter()
        .any(|good| lower.starts_with(good))
}

/// `AUTOLINK_RE`: `^[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^<>\x00-\x20]*$`.
fn is_autolink_url(url: &str) -> bool {
    let Some((scheme, rest)) = url.split_once(':') else { return false };
    let mut chars = scheme.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && (2..=32).contains(&scheme.len())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
        && rest.chars().all(|c| !matches!(c, '<' | '>' | '\0'..=' '))
}

/// `EMAIL_RE`.
fn is_email(url: &str) -> bool {
    let Some((local, domain)) = url.split_once('@') else { return false };
    !local.is_empty()
        && local.chars().all(|c| c.is_ascii_alphanumeric() || ".!#$%&'*+/=?^_`{|}~-".contains(c))
        && domain.split('.').all(|label| {
            let bytes = label.as_bytes();
            (1..=63).contains(&bytes.len())
                && bytes.first().is_some_and(u8::is_ascii_alphanumeric)
                && bytes.last().is_some_and(u8::is_ascii_alphanumeric)
                && bytes.iter().all(|b| b.is_ascii_alphanumeric() || *b == b'-')
        })
}

// ---- mdurl 2.1.0 -------------------------------------------------------------------------------

#[derive(Default)]
struct Url {
    protocol: Option<String>,
    slashes: bool,
    auth: Option<String>,
    port: Option<String>,
    hostname: Option<String>,
    hash: Option<String>,
    search: Option<String>,
    pathname: Option<String>,
}

fn is_hostname_part_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '+' | '_' | '-')
}
/// `/^[+a-z0-9A-Z_-]{0,63}$/` over UTF-16 code units.
fn hostname_part_ok(part: &str) -> bool {
    part.encode_utf16().count() <= 63 && part.chars().all(is_hostname_part_char)
}
fn slashed_protocol(protocol: &str) -> bool {
    matches!(
        protocol,
        "http"
            | "https"
            | "ftp"
            | "gopher"
            | "file"
            | "http:"
            | "https:"
            | "ftp:"
            | "gopher:"
            | "file:"
    )
}
fn first_index(rest: &str, chars: &[char]) -> Option<usize> {
    rest.char_indices().find(|(_, c)| chars.contains(c)).map(|(index, _)| index)
}

/// `mdurl.parse(url, true)`.
#[allow(clippy::too_many_lines)] // `Url.prototype.parse`, step for step.
fn parse_url(url: &str) -> Url {
    let mut parsed = Url::default();
    let mut rest = url.trim_matches(is_js_trim_space).to_owned();
    let scheme = rest
        .char_indices()
        .find(|(_, c)| !(c.is_ascii_alphanumeric() || matches!(c, '.' | '+' | '-')));
    let proto = match scheme {
        Some((end, ':')) if end > 0 => Some(rest[..=end].to_owned()),
        _ => None,
    };
    let lower_proto = proto.as_ref().map(|proto| proto.to_lowercase());
    if let Some(proto) = &proto {
        parsed.protocol = Some(proto.clone());
        rest = rest[proto.len()..].to_string();
    }
    let hostless =
        proto.as_deref().is_some_and(|proto| matches!(proto, "javascript" | "javascript:"));
    let slashes = rest.starts_with("//");
    if slashes && !hostless {
        rest = rest[2..].to_string();
        parsed.slashes = true;
    }
    if !hostless && (slashes || proto.as_deref().is_some_and(|proto| !slashed_protocol(proto))) {
        let host_end = first_index(&rest, &['/', '?', '#']);
        let at_sign = match host_end {
            None => rest.rfind('@'),
            Some(end) => rest[..=end.min(rest.len() - 1)].rfind('@'),
        };
        if let Some(at) = at_sign {
            parsed.auth = Some(rest[..at].to_owned());
            rest = rest[at + 1..].to_string();
        }
        let non_host = [
            '%', '/', '?', ';', '#', '\'', '{', '}', '|', '\\', '^', '`', '<', '>', '"', ' ', '\r',
            '\n', '\t',
        ];
        let mut host_end = first_index(&rest, &non_host).unwrap_or(rest.len());
        if host_end > 0 && rest[..host_end].ends_with(':') {
            host_end -= 1;
        }
        let mut host = rest[..host_end].to_owned();
        rest = rest[host_end..].to_string();
        // `parseHost`: a trailing `:digits` is the port.
        if let Some(colon) = host.rfind(':')
            && host[colon + 1..].bytes().all(|b| b.is_ascii_digit())
        {
            if colon + 1 < host.len() {
                parsed.port = Some(host[colon + 1..].to_owned());
            }
            host.truncate(colon);
        }
        let mut hostname = host;
        let ipv6 = hostname.starts_with('[') && hostname.ends_with(']');
        if !ipv6 {
            let parts: Vec<String> = hostname.split('.').map(str::to_owned).collect();
            for (i, part) in parts.iter().enumerate() {
                if part.is_empty() || hostname_part_ok(part) {
                    continue;
                }
                let replaced: String = part
                    .chars()
                    .flat_map(|c| {
                        let units = if (c as u32) > 127 { c.len_utf16() } else { 0 };
                        if units == 0 { vec![c] } else { vec!['x'; units] }
                    })
                    .collect();
                if hostname_part_ok(&replaced) {
                    continue;
                }
                let mut valid: Vec<String> = parts[..i].to_vec();
                let mut beyond: Vec<String> = parts[i + 1..].to_vec();
                let prefix: String =
                    part.chars().take_while(|c| is_hostname_part_char(*c)).take(63).collect();
                let tail = &part[prefix.len()..];
                if !tail.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
                    valid.push(prefix);
                    beyond.insert(0, tail.to_owned());
                }
                if !beyond.is_empty() {
                    rest = beyond.join(".") + &rest;
                }
                hostname = valid.join(".");
                break;
            }
        }
        if hostname.encode_utf16().count() > 255 {
            hostname.clear();
        }
        if ipv6 {
            hostname =
                hostname.get(1..hostname.len().saturating_sub(1)).unwrap_or_default().to_string();
        }
        parsed.hostname = Some(hostname);
    }
    if let Some(hash) = rest.find('#') {
        parsed.hash = Some(rest[hash..].to_owned());
        rest.truncate(hash);
    }
    if let Some(question) = rest.find('?') {
        parsed.search = Some(rest[question..].to_owned());
        rest.truncate(question);
    }
    if !rest.is_empty() {
        parsed.pathname = Some(rest);
    }
    if lower_proto.as_deref().is_some_and(slashed_protocol)
        && parsed.hostname.as_deref().is_some_and(|host| !host.is_empty())
        && parsed.pathname.is_none()
    {
        parsed.pathname = Some(String::new());
    }
    parsed
}

/// `mdurl.format`.
fn format_url(url: &Url) -> String {
    let mut out = url.protocol.clone().unwrap_or_default();
    if url.slashes {
        out.push_str("//");
    }
    if let Some(auth) = url.auth.as_deref().filter(|auth| !auth.is_empty()) {
        out.push_str(auth);
        out.push('@');
    }
    let hostname = url.hostname.as_deref().unwrap_or_default();
    if hostname.contains(':') {
        out.push('[');
        out.push_str(hostname);
        out.push(']');
    } else {
        out.push_str(hostname);
    }
    if let Some(port) = url.port.as_deref().filter(|port| !port.is_empty()) {
        out.push(':');
        out.push_str(port);
    }
    for part in [&url.pathname, &url.search, &url.hash] {
        out.push_str(part.as_deref().unwrap_or_default());
    }
    out
}

/// `mdurl.encode` with its default exclusions, keeping valid escapes.
fn encode(value: &str) -> String {
    const KEEP: &str = ";/?:@&=+$,-_.!~*'()#";
    let chars: Vec<char> = value.chars().collect();
    let mut out = String::with_capacity(value.len());
    let mut i = 0;
    while let Some(&c) = chars.get(i) {
        if c == '%'
            && chars.get(i + 1).is_some_and(char::is_ascii_hexdigit)
            && chars.get(i + 2).is_some_and(char::is_ascii_hexdigit)
        {
            out.extend(&chars[i..i + 3]);
            i += 3;
            continue;
        }
        if c.is_ascii_alphanumeric() || KEEP.contains(c) {
            out.push(c);
        } else {
            let mut buffer = [0; 4];
            for byte in c.encode_utf8(&mut buffer).bytes() {
                let _ = write!(out, "%{byte:02X}");
            }
        }
        i += 1;
    }
    out
}

/// `mdurl.decode(value, ";/?:@&=+$,#%")`.
fn decode(value: &str) -> String {
    const EXCLUDE: &str = ";/?:@&=+$,#%";
    let chars: Vec<char> = value.chars().collect();
    let hex = |i: usize| -> Option<u32> {
        let (high, low) = (chars.get(i + 1)?.to_digit(16)?, chars.get(i + 2)?.to_digit(16)?);
        (chars.get(i) == Some(&'%')).then_some(high * 16 + low)
    };
    let mut out = String::with_capacity(value.len());
    let mut i = 0;
    while i < chars.len() {
        let mut bytes = Vec::new();
        while let Some(byte) = hex(i + bytes.len() * 3) {
            bytes.push(byte);
        }
        if bytes.is_empty() {
            out.push(chars[i]);
            i += 1;
            continue;
        }
        i += bytes.len() * 3;
        let n = bytes.len();
        let mut k = 0;
        while k < n {
            let b1 = bytes[k];
            if b1 < 0x80 {
                let c = char::from_u32(b1).unwrap_or('\u{FFFD}');
                if EXCLUDE.contains(c) {
                    let _ = write!(out, "%{b1:02X}");
                } else {
                    out.push(c);
                }
                k += 1;
                continue;
            }
            let continuation =
                |index: usize| bytes.get(index).copied().filter(|b| b & 0xC0 == 0x80);
            if b1 & 0xE0 == 0xC0
                && k + 1 < n
                && let Some(b2) = continuation(k + 1)
            {
                let chr = ((b1 << 6) & 0x7C0) | (b2 & 0x3F);
                if chr < 0x80 {
                    out.push_str("\u{FFFD}\u{FFFD}");
                } else {
                    out.push(char::from_u32(chr).unwrap_or('\u{FFFD}'));
                }
                k += 2;
                continue;
            }
            if b1 & 0xF0 == 0xE0
                && k + 2 < n
                && let (Some(b2), Some(b3)) = (continuation(k + 1), continuation(k + 2))
            {
                let chr = ((b1 << 12) & 0xF000) | ((b2 << 6) & 0xFC0) | (b3 & 0x3F);
                if chr < 0x800 || (0xD800..=0xDFFF).contains(&chr) {
                    out.push_str("\u{FFFD}\u{FFFD}\u{FFFD}");
                } else {
                    out.push(char::from_u32(chr).unwrap_or('\u{FFFD}'));
                }
                k += 3;
                continue;
            }
            if b1 & 0xF8 == 0xF0
                && k + 3 < n
                && let (Some(b2), Some(b3), Some(b4)) =
                    (continuation(k + 1), continuation(k + 2), continuation(k + 3))
            {
                let chr = ((b1 << 18) & 0x1C_0000)
                    | ((b2 << 12) & 0x3_F000)
                    | ((b3 << 6) & 0xFC0)
                    | (b4 & 0x3F);
                if (0x1_0000..=0x10_FFFF).contains(&chr) {
                    out.push(char::from_u32(chr).unwrap_or('\u{FFFD}'));
                } else {
                    out.push_str("\u{FFFD}\u{FFFD}\u{FFFD}\u{FFFD}");
                }
                k += 4;
                continue;
            }
            out.push('\u{FFFD}');
            k += 1;
        }
    }
    out
}

fn recode_hostname(url: &Url) -> bool {
    url.hostname.as_deref().is_some_and(|host| !host.is_empty())
        && url
            .protocol
            .as_deref()
            .is_none_or(|protocol| matches!(protocol, "http:" | "https:" | "mailto:"))
}

/// `md.normalizeLink`. Host names here are ASCII (canonical targets), which `toASCII` keeps.
fn normalize_link(url: &str) -> String {
    let mut parsed = parse_url(url);
    if recode_hostname(&parsed) {
        parsed.hostname = parsed.hostname.map(|host| map_domain_separators(&host));
    }
    parsed.auth = parsed.auth.map(|auth| encode(&auth));
    parsed.hostname = parsed.hostname.map(|host| encode(&host));
    parsed.pathname = parsed.pathname.map(|path| encode(&path));
    parsed.search = parsed.search.map(|search| encode(&search));
    parsed.hash = parsed.hash.map(|hash| encode(&hash));
    format_url(&parsed)
}

/// `md.normalizeLinkText`.
fn normalize_link_text(url: &str) -> String {
    let mut parsed = parse_url(url);
    if recode_hostname(&parsed)
        && let Some(unicode) = parsed.hostname.as_deref().and_then(to_unicode)
    {
        parsed.hostname = Some(unicode);
    }
    decode(&format_url(&parsed))
}

/// `punycode.toASCII` of an ASCII domain: label separators become `.`.
fn map_domain_separators(domain: &str) -> String {
    let (prefix, domain) = match domain.split_once('@') {
        Some((local, rest)) => (format!("{local}@"), rest.split('@').next().unwrap_or_default()),
        None => (String::new(), domain),
    };
    prefix + &domain.replace(['\u{3002}', '\u{FF0E}', '\u{FF61}'], ".")
}

/// `punycode.toUnicode`; `None` when it throws (the caller then keeps the host name).
fn to_unicode(domain: &str) -> Option<String> {
    let (prefix, domain) = match domain.split_once('@') {
        Some((local, rest)) => (format!("{local}@"), rest.split('@').next().unwrap_or_default()),
        None => (String::new(), domain),
    };
    let labels = domain
        .replace(['\u{3002}', '\u{FF0E}', '\u{FF61}'], ".")
        .split('.')
        .map(|label| match label.strip_prefix("xn--") {
            Some(encoded) => punycode_decode(&encoded.to_lowercase()),
            None => Some(label.to_owned()),
        })
        .collect::<Option<Vec<_>>>()?;
    Some(prefix + &labels.join("."))
}

#[allow(clippy::many_single_char_names)] // The RFC 3492 / punycode.js names.
/// `punycode.decode`; `None` on `not-basic`, `invalid-input`, `overflow` or an invalid scalar.
fn punycode_decode(input: &str) -> Option<String> {
    const BASE: u64 = 36;
    const MAX_INT: u64 = 0x7FFF_FFFF;
    let input: Vec<char> = input.chars().collect();
    let basic = input.iter().rposition(|c| *c == '-').unwrap_or(0);
    let mut output: Vec<u64> = Vec::with_capacity(input.len());
    for c in &input[..basic] {
        if !c.is_ascii() {
            return None;
        }
        output.push(u64::from(*c));
    }
    let (mut i, mut n, mut bias) = (0_u64, 128_u64, 72_u64);
    let mut index = if basic > 0 { basic + 1 } else { 0 };
    while index < input.len() {
        let old_i = i;
        let (mut w, mut k) = (1_u64, BASE);
        loop {
            let c = *input.get(index)?;
            index += 1;
            let digit = match c {
                '0'..='9' => u64::from(c) - 0x30 + 26,
                'A'..='Z' => u64::from(c) - 0x41,
                'a'..='z' => u64::from(c) - 0x61,
                _ => BASE,
            };
            if digit >= BASE || digit > (MAX_INT - i) / w {
                return None;
            }
            i += digit * w;
            let t = if k <= bias {
                1
            } else if k >= bias + 26 {
                26
            } else {
                k - bias
            };
            if digit < t {
                break;
            }
            if w > MAX_INT / (BASE - t) {
                return None;
            }
            w *= BASE - t;
            k += BASE;
        }
        let out = output.len() as u64 + 1;
        bias = punycode_adapt(i - old_i, out, old_i == 0);
        if i / out > MAX_INT - n {
            return None;
        }
        n += i / out;
        i %= out;
        output.insert(usize::try_from(i).ok()?, n);
        i += 1;
    }
    output
        .into_iter()
        .map(|point| {
            let point = u32::try_from(point).ok().filter(|point| *point <= 0x10_FFFF)?;
            // `String.fromCodePoint` admits surrogate code points; they only matter for equality here.
            Some(char::from_u32(point).unwrap_or('\u{FFFD}'))
        })
        .collect()
}

const fn punycode_adapt(delta: u64, points: u64, first: bool) -> u64 {
    let mut delta = if first { delta / 700 } else { delta >> 1 };
    delta += delta / points;
    let mut k = 0;
    while delta > (35 * 26) >> 1 {
        delta /= 35;
        k += 36;
    }
    k + (36 * delta) / (delta + 38)
}
