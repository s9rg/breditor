//! Validate the bounded HTTP envelope before a worker is permitted to run. The nested JSON
//! uses the same parser as `serde_json::Value`, but the parent discards it without building a tree.
use serde::{Deserialize, Deserializer, de};
use std::fmt;

pub(super) struct JsonSyntax;
pub(super) struct JsonArraySyntax;

impl<'de> Deserialize<'de> for JsonSyntax {
    fn deserialize<D: Deserializer<'de>>(decoder: D) -> Result<Self, D::Error> {
        decoder.deserialize_any(JsonVisitor)
    }
}

impl<'de> Deserialize<'de> for JsonArraySyntax {
    fn deserialize<D: Deserializer<'de>>(decoder: D) -> Result<Self, D::Error> {
        decoder.deserialize_seq(JsonVisitor).map(|_| Self)
    }
}

struct JsonVisitor;

impl<'de> de::Visitor<'de> for JsonVisitor {
    type Value = JsonSyntax;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a JSON value")
    }

    fn visit_bool<E: de::Error>(self, _value: bool) -> Result<Self::Value, E> {
        Ok(JsonSyntax)
    }

    fn visit_i64<E: de::Error>(self, _value: i64) -> Result<Self::Value, E> {
        Ok(JsonSyntax)
    }

    fn visit_u64<E: de::Error>(self, _value: u64) -> Result<Self::Value, E> {
        Ok(JsonSyntax)
    }

    fn visit_f64<E: de::Error>(self, _value: f64) -> Result<Self::Value, E> {
        Ok(JsonSyntax)
    }

    fn visit_str<E: de::Error>(self, _value: &str) -> Result<Self::Value, E> {
        Ok(JsonSyntax)
    }

    fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> {
        Ok(JsonSyntax)
    }

    fn visit_seq<S: de::SeqAccess<'de>>(self, mut seq: S) -> Result<Self::Value, S::Error> {
        while seq.next_element::<JsonSyntax>()?.is_some() {}
        Ok(JsonSyntax)
    }

    fn visit_map<M: de::MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
        let Some(FirstKey(raw)) = map.next_key()? else { return Ok(JsonSyntax) };
        if raw {
            // With the locked raw_value feature, Value treats this first object key as an
            // encoded JSON value. Preserve its parsing and error precedence as well.
            let encoded: String = map.next_value()?;
            return serde_json::from_str(&encoded).map_err(de::Error::custom);
        }
        map.next_value::<JsonSyntax>()?;
        while map.next_entry::<JsonSyntax, JsonSyntax>()?.is_some() {}
        Ok(JsonSyntax)
    }
}

struct FirstKey(bool);

impl<'de> Deserialize<'de> for FirstKey {
    fn deserialize<D: Deserializer<'de>>(decoder: D) -> Result<Self, D::Error> {
        struct KeyVisitor;

        impl de::Visitor<'_> for KeyVisitor {
            type Value = FirstKey;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a JSON object key")
            }

            fn visit_str<E: de::Error>(self, key: &str) -> Result<Self::Value, E> {
                Ok(FirstKey(key == "$serde_json::private::RawValue"))
            }
        }

        decoder.deserialize_str(KeyVisitor)
    }
}

#[cfg(test)]
mod tests {
    use super::{JsonArraySyntax, JsonSyntax};
    use serde_json::Value;

    #[test]
    fn streamed_syntax_agrees_with_materialized_json_values() {
        for body in [
            "null",
            "true",
            "-42",
            "18446744073709551615",
            "3.2e-1",
            "1e999",
            r#""你好 \n \u2615""#,
            r#"{"items":[null,{},[],{"enabled":false}],"items":["second"]}"#,
            r#"{"$serde_json::private::RawValue":"[true]"}"#,
            r#"{"$serde_json::private::RawValue":"[true,]"}"#,
            r#"{"items":[],}"#,
            "[true] [false]",
        ] {
            assert_eq!(
                serde_json::from_str::<JsonSyntax>(body).is_ok(),
                serde_json::from_str::<Value>(body).is_ok(),
                "value syntax for {body}"
            );
            assert_eq!(
                serde_json::from_str::<JsonArraySyntax>(body).is_ok(),
                serde_json::from_str::<Vec<Value>>(body).is_ok(),
                "array syntax for {body}"
            );
        }
    }
}
