//! A strict reader of the Prometheus text exposition format, version 0.0.4, as far as the relay's
//! `/metrics` uses it: `# HELP` and `# TYPE` once per family, before its samples; contiguous
//! families; valid metric and label names; quoted, escaped label values; numeric values; a final
//! newline; no duplicate series; counters named `*_total`.
#![allow(dead_code)]
use std::collections::{BTreeMap, BTreeSet};

/// One sample: metric name, labels in written order, value.
#[derive(Debug, Clone, PartialEq)]
pub struct Sample {
    pub name: String,
    pub labels: Vec<(String, String)>,
    pub value: f64,
}

/// A checked exposition.
#[derive(Debug)]
pub struct Exposition {
    pub types: BTreeMap<String, String>,
    pub samples: Vec<Sample>,
}

impl Exposition {
    /// The value of the series `name` with exactly `labels`.
    pub fn value(&self, name: &str, labels: &[(&str, &str)]) -> Option<f64> {
        self.samples
            .iter()
            .find(|sample| {
                sample.name == name
                    && sample.labels.len() == labels.len()
                    && labels.iter().all(|(k, v)| {
                        sample.labels.iter().any(|(key, value)| key == k && value == v)
                    })
            })
            .map(|sample| sample.value)
    }
    /// Every label value, for the forbidden-value checks.
    pub fn label_values(&self) -> BTreeSet<String> {
        self.samples.iter().flat_map(|s| s.labels.iter().map(|(_, v)| v.clone())).collect()
    }
}

fn metric_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes.next().is_some_and(|b| b.is_ascii_alphabetic() || b == b'_' || b == b':')
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b':')
}
fn label_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes.next().is_some_and(|b| b.is_ascii_alphabetic() || b == b'_')
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// Parse `text`, or name the first violation.
#[allow(clippy::too_many_lines)]
pub fn parse(text: &str) -> Result<Exposition, String> {
    if !text.ends_with('\n') {
        return Err("the exposition must end with a newline".into());
    }
    let mut types: BTreeMap<String, String> = BTreeMap::new();
    let mut helped: BTreeSet<String> = BTreeSet::new();
    let mut finished: BTreeSet<String> = BTreeSet::new();
    let mut current: Option<String> = None;
    let mut samples = Vec::new();
    let mut series = BTreeSet::new();
    for (number, line) in text.lines().enumerate() {
        let at = |message: &str| format!("line {}: {message}: {line:?}", number + 1);
        if line.is_empty() {
            return Err(at("empty line"));
        }
        if let Some(rest) = line.strip_prefix("# ") {
            let mut parts = rest.splitn(3, ' ');
            let (keyword, name) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
            let detail = parts.next().unwrap_or("");
            if !metric_name(name) {
                return Err(at("invalid metric name"));
            }
            if current.as_deref() != Some(name) {
                if let Some(previous) = current.take() {
                    finished.insert(previous);
                }
                if finished.contains(name) {
                    return Err(at("family is not contiguous"));
                }
                current = Some(name.to_owned());
            }
            match keyword {
                "HELP" => {
                    if !helped.insert(name.to_owned()) {
                        return Err(at("second HELP"));
                    }
                    let mut escaped = false;
                    for c in detail.chars() {
                        if escaped && c != '\\' && c != 'n' {
                            return Err(at("invalid HELP escape"));
                        }
                        escaped = !escaped && c == '\\';
                    }
                }
                "TYPE" => {
                    if !["counter", "gauge", "histogram", "summary", "untyped"].contains(&detail) {
                        return Err(at("invalid TYPE"));
                    }
                    if types.insert(name.to_owned(), detail.to_owned()).is_some() {
                        return Err(at("second TYPE"));
                    }
                    if samples.iter().any(|s: &Sample| s.name == name) {
                        return Err(at("TYPE after samples"));
                    }
                }
                _ => return Err(at("unknown comment keyword")),
            }
            continue;
        }
        if line.starts_with('#') {
            return Err(at("comment without a space"));
        }
        let name_end = line.find(['{', ' ']).ok_or_else(|| at("no value"))?;
        let name = &line[..name_end];
        if !metric_name(name) {
            return Err(at("invalid metric name"));
        }
        if current.as_deref() != Some(name) {
            if let Some(previous) = current.take() {
                finished.insert(previous);
            }
            if finished.contains(name) {
                return Err(at("family is not contiguous"));
            }
            current = Some(name.to_owned());
        }
        let mut rest = &line[name_end..];
        let mut labels = Vec::new();
        if let Some(body) = rest.strip_prefix('{') {
            let chars: Vec<char> = body.chars().collect();
            let mut i = 0;
            if chars.first() == Some(&'}') {
                return Err(at("empty label set"));
            }
            loop {
                let key_start = i;
                while i < chars.len() && chars[i] != '=' {
                    i += 1;
                }
                let key: String = chars[key_start..i].iter().collect();
                if i >= chars.len() || !label_name(&key) {
                    return Err(at("invalid label name"));
                }
                i += 1;
                if chars.get(i) != Some(&'"') {
                    return Err(at("unquoted label value"));
                }
                i += 1;
                let mut value = String::new();
                loop {
                    match chars.get(i) {
                        Some('"') => break,
                        Some('\\') => {
                            i += 1;
                            match chars.get(i) {
                                Some('\\') => value.push('\\'),
                                Some('"') => value.push('"'),
                                Some('n') => value.push('\n'),
                                _ => return Err(at("invalid label escape")),
                            }
                        }
                        None => return Err(at("unterminated label value")),
                        Some(c) => value.push(*c),
                    }
                    i += 1;
                }
                i += 1;
                if labels.iter().any(|(k, _): &(String, String)| *k == key) {
                    return Err(at("duplicate label"));
                }
                labels.push((key, value));
                match chars.get(i) {
                    Some(',') => i += 1,
                    Some('}') => {
                        i += 1;
                        break;
                    }
                    _ => return Err(at("expected , or }")),
                }
            }
            let consumed: usize = chars[..i].iter().map(|c| c.len_utf8()).sum();
            rest = &body[consumed..];
        }
        let fields: Vec<&str> =
            rest.strip_prefix(' ').ok_or_else(|| at("no space before value"))?.split(' ').collect();
        if fields.is_empty() || fields.len() > 2 {
            return Err(at("expected value [timestamp]"));
        }
        let value: f64 = match fields[0] {
            "+Inf" => f64::INFINITY,
            "-Inf" => f64::NEG_INFINITY,
            "NaN" => f64::NAN,
            other => other.parse().map_err(|_| at("invalid value"))?,
        };
        if let Some(timestamp) = fields.get(1) {
            timestamp.parse::<i64>().map_err(|_| at("invalid timestamp"))?;
        }
        let kind = types.get(name).ok_or_else(|| at("sample before its TYPE"))?;
        if kind == "counter" && (!name.ends_with("_total") || value < 0.0) {
            return Err(at("counter must be *_total and non-negative"));
        }
        let mut key = labels.clone();
        key.sort();
        if !series.insert((name.to_owned(), key)) {
            return Err(at("duplicate series"));
        }
        samples.push(Sample { name: name.to_owned(), labels, value });
    }
    Ok(Exposition { types, samples })
}

#[test]
fn the_reader_refuses_malformed_expositions() {
    let good = "# HELP a_total x\n# TYPE a_total counter\na_total{k=\"v\\\"\"} 1\n";
    let parsed = parse(good).expect("valid");
    assert_eq!(parsed.value("a_total", &[("k", "v\"")]), Some(1.0));
    for bad in [
        "# TYPE a_total counter\na_total 1",
        "a 1\n",
        "# TYPE a gauge\na{k=v} 1\n",
        "# TYPE a gauge\na 1\na 2\n",
        "# TYPE a counter\na 1\n",
        "# TYPE a gauge\n# TYPE b gauge\nb 1\na 1\n",
        "# TYPE a gauge\na{k=\"\\x\"} 1\n",
        "# TYPE a gauge\na one\n",
    ] {
        assert!(parse(bad).is_err(), "{bad:?}");
    }
}
