//! Object-only strict JSON for closed native intent payloads.
use serde::Deserialize;
use serde::de::{Error as _, Unexpected};

/// Decode `input` into a derived struct only when its top-level JSON value is an object.
///
/// Serde fills a derived struct from a JSON array too, matching fields by position, and
/// `deny_unknown_fields` does not stop that: `["a","b"]` would be read as `{"x":"a","y":"b"}`
/// and `[]` as an all-default struct. Rejecting a leading `[` keeps every other failure exactly
/// as serde reports it, duplicate keys included (decoding through a map first would let the
/// last duplicate win silently).
pub(crate) fn from_object_str<'a, T: Deserialize<'a>>(
    input: &'a str,
) -> Result<T, serde_json::Error> {
    if input.trim_start_matches([' ', '\t', '\n', '\r']).starts_with('[') {
        return Err(serde_json::Error::invalid_type(Unexpected::Seq, &"a JSON object"));
    }
    serde_json::from_str(input)
}

#[cfg(test)]
mod tests {
    use super::from_object_str;
    use serde::Deserialize;

    #[derive(Debug, Deserialize, PartialEq)]
    #[serde(deny_unknown_fields)]
    struct Pair {
        a: String,
        #[serde(default)]
        b: Option<u8>,
    }

    #[test]
    fn arrays_are_refused_and_objects_still_decode_strictly() {
        for array in [r#"["x",1]"#, r#" ["x"]"#, "\n\t[]", "[]"] {
            let category = from_object_str::<Pair>(array).map_err(|e| e.classify()).err();
            assert_eq!(category, Some(serde_json::error::Category::Data), "{array}");
        }
        assert_eq!(
            from_object_str::<Pair>(r#" {"a":"x","b":1}"#).ok(),
            Some(Pair { a: "x".into(), b: Some(1) })
        );
        assert!(from_object_str::<Pair>(r#"{"a":"x","a":"y"}"#).is_err(), "duplicate key");
        assert!(from_object_str::<Pair>(r#"{"a":"x","c":1}"#).is_err(), "unknown key");
        assert_eq!(
            from_object_str::<Pair>("").map_err(|e| e.classify()).err(),
            Some(serde_json::error::Category::Eof)
        );
        assert_eq!(
            from_object_str::<Pair>("x").map_err(|e| e.classify()).err(),
            Some(serde_json::error::Category::Syntax)
        );
    }
}
