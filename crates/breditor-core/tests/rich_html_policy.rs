//! The shared canonical HTML checker (`rich_content/html_policy.rs`): the embed snippet law is
//! exactly the checker under `RICH_EMBED_HTML_POLICY`, and another feature's policy widens or
//! narrows only the lists it names while the canonical form stays the same.
#![cfg(feature = "experimental-rich-content")]
use breditor_core::rich_content::{
    RICH_EMBED_HTML_POLICY, RichHtmlPolicy, rich_embed_html_attribute_admitted,
    rich_embed_html_snippet, rich_html_admitted,
};

/// Admitted and refused fragments of the embed default (the slice 12a corpus).
const CORPUS: &[(&str, bool)] = &[
    ("<p>Hi &amp; <b>bold</b><br><a href=\"https://example.com/\">x</a></p>", true),
    ("<p dir=\"ltr\" title=\"a &quot;b&quot;\">t</p>", true),
    ("<ol start=\"3\"><li>three</li></ol>", true),
    ("<table><tbody><tr><td colspan=\"2\">c</td></tr></tbody></table>", true),
    ("say \"hi\"&nbsp;<i>now</i>", true),
    ("<P>x</P>", false),
    ("<p title=\"a\" dir=\"ltr\">x</p>", false),
    ("<p onclick=\"x()\">x</p>", false),
    ("<p style=\"color:red\">x</p>", false),
    ("<p class=\"c\">x</p>", false),
    ("<script>x</script>", false),
    ("<img src=\"x\">", false),
    ("<iframe src=\"https://example.com/\"></iframe>", false),
    ("<a href=\"javascript:alert(1)\">x</a>", false),
    ("<a href=\"data:text/html,x\">x</a>", false),
    ("<p>a < b</p>", false),
    ("<p>x", false),
    ("<!-- c --><p>x</p>", false),
    ("<ol start=\"0\"><li>x</li></ol>", false),
    ("<td rowspan=\"1001\">x</td>", false),
];

#[test]
fn the_embed_snippet_law_is_the_checker_under_the_embed_policy() {
    for (fragment, expected) in CORPUS {
        assert_eq!(rich_embed_html_snippet::admitted(fragment), *expected, "{fragment}");
        assert_eq!(rich_html_admitted(&RICH_EMBED_HTML_POLICY, fragment), *expected, "{fragment}");
    }
    assert_eq!(rich_embed_html_snippet::ELEMENTS, RICH_EMBED_HTML_POLICY.elements);
    assert_eq!(RICH_EMBED_HTML_POLICY.elements.len(), 54);
    assert_eq!(RICH_EMBED_HTML_POLICY.void_elements, &["br", "hr"]);
    assert_eq!(RICH_EMBED_HTML_POLICY.max_depth, 64);
    for (element, attribute, value, expected) in [
        ("a", "href", "https://example.com/", true),
        ("p", "href", "https://example.com/", false),
        ("td", "colspan", "1000", true),
        ("ol", "start", "10000", false),
        ("p", "lang", "de-CH", true),
        ("p", "style", "x", false),
    ] {
        assert_eq!(
            rich_embed_html_attribute_admitted(element, attribute, value),
            expected,
            "{element} {attribute}={value}"
        );
        assert_eq!(
            rich_embed_html_snippet::attribute_admitted(element, attribute, value),
            expected
        );
    }
}

fn data_any(_element: &str, attribute: &str, _value: &str) -> bool {
    attribute.starts_with("data-")
}

#[test]
fn attribute_names_stay_canonical_under_a_permissive_policy() {
    let policy =
        RichHtmlPolicy { elements: &["p"], void_elements: &[], attribute: data_any, max_depth: 4 };
    assert!(rich_html_admitted(&policy, "<p data-a=\"1\" data-b=\"2\">x</p>"));
    for hostile in [
        "<p data-x>y=\"1\">x</p>",
        "<p data-X=\"1\">x</p>",
        "<p data-a\"b=\"1\">x</p>",
        "<p data-a/b=\"1\">x</p>",
        "<p data-b=\"1\" data-a=\"2\">x</p>",
    ] {
        assert!(!rich_html_admitted(&policy, hostile), "{hostile}");
    }
}

fn class_only(_element: &str, attribute: &str, value: &str) -> bool {
    attribute == "class" && !value.is_empty() && value.bytes().all(|b| b.is_ascii_lowercase())
}

#[test]
fn another_policy_changes_only_its_lists_and_keeps_the_canonical_form() {
    let policy = RichHtmlPolicy {
        elements: &["section", "img"],
        void_elements: &["img"],
        attribute: class_only,
        max_depth: 2,
    };
    assert!(rich_html_admitted(&policy, "<section class=\"note\"><img></section>"));
    // Not in this policy, even though the embed default admits it.
    assert!(!rich_html_admitted(&policy, "<p>x</p>"));
    assert!(!rich_html_admitted(&policy, "<section title=\"t\">x</section>"));
    // The canonical form is shared: escapes, order, case and closing are policy-independent.
    assert!(!rich_html_admitted(&policy, "<section>a & b</section>"));
    assert!(!rich_html_admitted(&policy, "<SECTION>x</SECTION>"));
    assert!(!rich_html_admitted(&policy, "<section>x"));
    assert!(!rich_html_admitted(&policy, "<img></img>"));
    // Its own depth bound.
    assert!(rich_html_admitted(&policy, "<section><section>x</section></section>"));
    assert!(!rich_html_admitted(
        &policy,
        "<section><section><section>x</section></section></section>"
    ));
    // The embed default never admits what only this policy lists.
    assert!(!rich_html_admitted(&RICH_EMBED_HTML_POLICY, "<section class=\"note\">x</section>"));
    assert!(!rich_html_admitted(&RICH_EMBED_HTML_POLICY, "<img>"));
}
