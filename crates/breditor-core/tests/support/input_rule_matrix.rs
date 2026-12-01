//! The input-rule matrix (`docs/RICH_INPUT_RULES.md`, "Rule matrix"): one typed sample per native rule.
//!
//! Shared by the local (`rich_input_rule_matrix.rs`) and causal (`input_rule_matrix_contracts.rs`)
//! contract tests. Coverage is derived from the native registries, not from this list:
//! [`expected_labels`] is `RichInputRuleKind::markdown_catalog()` (whose variant families a core
//! unit test checks; payload values such as list kinds are listed by hand) plus every
//! `RichTypographyRule::all()` entry, [`label`] is an exhaustive match
//! with no wildcard, inline labels come from each format's qualified name, and every
//! `RICH_MARKDOWN_INLINE_DELIMITERS` spelling must close one sample. The same labels are checked in
//! as `tests/fixtures/input-rule-matrix-labels.json`, which the browser matrix must cover too.
use super::fixture;
use breditor_core::rich_content::{
    RICH_MARKDOWN_INLINE_DELIMITERS, RICH_TYPOGRAPHY_GROUPS, RichInputRuleKind, RichInputRuleSet,
    RichListKind, RichQuoteStyle, RichTypographyConfig, RichTypographyRule, StandardInlineFormatV1,
};
use serde_json::{Value, json};
use std::collections::BTreeSet;

/// Which selected rule set one sample runs under.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Rules {
    Markdown,
    Autolink,
    /// `typography-v1` with every group selected, including the non-default `misc`.
    Typography,
}
impl Rules {
    pub(crate) fn set(self) -> RichInputRuleSet {
        match self {
            Self::Markdown => RichInputRuleSet::MARKDOWN_V1,
            Self::Autolink => RichInputRuleSet::AUTOLINK_V1,
            Self::Typography => RichInputRuleSet::typography_with(
                RichTypographyConfig::try_new(
                    Some(&RICH_TYPOGRAPHY_GROUPS),
                    &[],
                    RichQuoteStyle::ENGLISH,
                )
                .unwrap_or(RichTypographyConfig::DEFAULT),
            ),
        }
    }
}

/// One sample: `prefix` is typed literally at `caret`, then `trigger` is the rule's trigger input.
pub(crate) struct Case {
    /// The exact matched kind, as [`label`] spells it.
    pub(crate) label: String,
    pub(crate) rules: Rules,
    /// Document children (the block that receives input is always `body`).
    pub(crate) children: Vec<Value>,
    /// UTF-16 caret in `body` before the prefix.
    pub(crate) caret: u32,
    pub(crate) prefix: &'static str,
    pub(crate) trigger: &'static str,
}

/// A stable name for every matched kind. Exhaustive on purpose: no wildcard arm.
pub(crate) fn label(kind: &RichInputRuleKind) -> String {
    let list = |kind: &RichListKind| match kind {
        RichListKind::Bullet => "bullet",
        RichListKind::Ordered(_) => "ordered",
    };
    match kind {
        RichInputRuleKind::Heading(level) => format!("heading-{level}"),
        RichInputRuleKind::List(kind) => format!("list-{}", list(kind)),
        RichInputRuleKind::Blockquote => "blockquote".into(),
        RichInputRuleKind::Task(checked) => format!("task-{checked}"),
        RichInputRuleKind::Code(language) => {
            if language.is_some() {
                "code-language".into()
            } else {
                "code".into()
            }
        }
        RichInputRuleKind::HorizontalRule => "horizontal-rule".into(),
        RichInputRuleKind::Inline(format) => format!("inline-{}", inline(*format)),
        RichInputRuleKind::Link => "link".into(),
        RichInputRuleKind::ListJoin(kind) => format!("list-join-{}", list(kind)),
        RichInputRuleKind::TaskJoin(checked) => format!("task-join-{checked}"),
        RichInputRuleKind::ListItemTask(checked) => format!("list-item-task-{checked}"),
        RichInputRuleKind::CodeExit => "code-exit".into(),
        RichInputRuleKind::Typography(rule) => format!("typography-{}", rule.name()),
    }
}
/// The local part of the format's qualified name (`breditor/strong` is `strong`).
fn inline(format: StandardInlineFormatV1) -> String {
    let kind = format.kind();
    let name = kind.as_str();
    name.rsplit_once('/').map_or(name, |(_, local)| local).to_owned()
}

/// Every label the native policies can produce: the Markdown catalog, then the typography registry.
pub(crate) fn expected_labels() -> BTreeSet<String> {
    let mut labels: BTreeSet<String> =
        RichInputRuleKind::markdown_catalog().iter().map(label).collect();
    labels.extend(RichTypographyRule::all().map(|rule| format!("typography-{}", rule.name())));
    labels
}

/// Inline delimiter spellings with no sample that closes on them.
pub(crate) fn missing_inline_spellings(cases: &[Case]) -> Vec<&'static str> {
    RICH_MARKDOWN_INLINE_DELIMITERS
        .iter()
        .filter(|(marker, format)| {
            let label = format!("inline-{}", inline(*format));
            !cases.iter().any(|case| {
                let typed = format!("{}{}", case.prefix, case.trigger);
                // The sample closes on this marker and opens with it too (`a **b**`).
                case.label == label
                    && typed.ends_with(marker)
                    && typed[..typed.len() - marker.len()].contains(marker)
                    && !marker
                        .chars()
                        .next()
                        .is_some_and(|first| typed.ends_with(&format!("{first}{marker}")))
            })
        })
        .map(|(marker, _)| *marker)
        .collect()
}

fn p(id: &str, text: &str) -> Value {
    fixture::paragraph(id, text)
}
fn item(id: &str, children: Vec<Value>) -> Value {
    fixture::element("list-item", id, children)
}
fn code(id: &str, text: &str) -> Value {
    json!({"kind":"element","type":"breditor/code-block","entityId":null,"properties":{"breditor/block-id":id},"children":[{"kind":"text","text":text,"formats":[]}]})
}
fn case(label: &str, rules: Rules, prefix: &'static str, trigger: &'static str) -> Case {
    Case { label: label.into(), rules, children: vec![p("body", "")], caret: 0, prefix, trigger }
}

/// Every `markdown-v1` sample.
fn markdown_cases() -> Vec<Case> {
    use Rules::Markdown;
    let mut all = vec![];
    for (level, marker) in ["#", "##", "###", "####", "#####", "######"].into_iter().enumerate() {
        all.push(case(&format!("heading-{}", level + 1), Markdown, marker, " "));
    }
    for (label, prefix, trigger) in [
        ("list-bullet", "-", " "),
        ("list-bullet", "+", " "),
        ("list-bullet", "*", " "),
        ("list-ordered", "1.", " "),
        ("list-ordered", "7)", " "),
        ("blockquote", ">", " "),
        ("task-false", "[ ]", " "),
        ("task-true", "[x]", " "),
        ("task-true", "[X]", " "),
        ("code", "```", " "),
        ("code-language", "```rust", " "),
        ("horizontal-rule", "---", " "),
        ("horizontal-rule", "***", " "),
        ("horizontal-rule", "___", " "),
        ("inline-strong", "a **b*", "*"),
        ("inline-strong", "a __b_", "_"),
        ("inline-italic", "a *b", "*"),
        ("inline-italic", "a _b", "_"),
        ("inline-strike", "a ~~b~", "~"),
        ("inline-code", "a `b", "`"),
    ] {
        all.push(case(label, Markdown, prefix, trigger));
    }
    let list = |id: &str, kind: &str| {
        let mut list = fixture::element(kind, id, vec![item("li", vec![p("lp", "one")])]);
        if kind == "ordered-list" {
            list["properties"]["breditor/start"] = 1.into();
        }
        list
    };
    let tasks = || {
        let mut task = fixture::element("task-item", "ti", vec![p("tp", "one")]);
        task["properties"]["breditor/checked"] = json!(false);
        fixture::element("task-list", "tl", vec![task])
    };
    for (label, children, prefix) in [
        ("list-join-bullet", vec![list("l", "bullet-list"), p("body", "")], "-"),
        ("list-join-ordered", vec![list("l", "ordered-list"), p("body", "")], "2."),
        ("task-join-false", vec![tasks(), p("body", "")], "[ ]"),
        ("task-join-true", vec![tasks(), p("body", "")], "[x]"),
        (
            "list-item-task-false",
            vec![fixture::element("bullet-list", "l", vec![item("li", vec![p("body", "one")])])],
            "[ ]",
        ),
        (
            "list-item-task-true",
            vec![fixture::element("bullet-list", "l", vec![item("li", vec![p("body", "one")])])],
            "[x]",
        ),
    ] {
        all.push(Case {
            label: label.into(),
            rules: Markdown,
            children,
            caret: 0,
            prefix,
            trigger: " ",
        });
    }
    all.push(Case {
        label: "code-exit".into(),
        rules: Markdown,
        children: vec![code("body", "x\n\n")],
        caret: 3,
        prefix: "",
        trigger: "\n",
    });
    all
}

/// The complete matrix. Several spellings may share one label.
pub(crate) fn cases() -> Vec<Case> {
    use Rules::{Autolink, Typography};
    let mut all = markdown_cases();
    all.push(case("link", Autolink, "see https://example.com/a", " "));
    all.push(case("link", Autolink, "www.example.com", " "));
    for (rule, prefix, trigger) in [
        ("ellipsis", "wait..", "."),
        ("enDash", "a --", " "),
        ("emDash", "a ---", " "),
        ("quotesPrimary", "say ", "\""),
        ("quotesSecondary", "it", "'"),
        ("copyright", "(c", ")"),
        ("registeredTrademark", "(r", ")"),
        ("trademark", "(tm", ")"),
        ("oneHalf", "a 1/2", " "),
        ("oneThird", "a 1/3", " "),
        ("twoThirds", "a 2/3", " "),
        ("oneQuarter", "a 1/4", " "),
        ("threeQuarters", "a 3/4", " "),
        ("lessThanOrEqual", "a <", "="),
        ("greaterThanOrEqual", "a >", "="),
        ("notEqual", "a !", "="),
        ("arrowLeft", "a <-", " "),
        ("arrowRight", "a ->", " "),
        ("servicemark", "(sm", ")"),
        ("plusMinus", "+/", "-"),
        ("laquo", "a <", "<"),
        ("raquo", "a >", ">"),
        ("superscriptTwo", "x^", "2"),
        ("superscriptThree", "x^", "3"),
    ] {
        all.push(case(&format!("typography-{rule}"), Typography, prefix, trigger));
    }
    all
}

/// A key that is no trigger under any rule set: typed after literal input, it never converts it.
pub(crate) const NEUTRAL: &str = "z";
