use std::{collections::HashMap, sync::Arc};

use crate::document::{Document, NodeRef};

use super::{
    DocumentJsonCodecV2, DocumentV2CodecError, JsonFailure,
    document_encoding::{DocumentShellEncodingV2, NodeEncoding},
};

/// Canonical JSON of the top-level blocks of the last document a codec encoded through this cache.
///
/// Rich owners publish a new immutable document after every edit, and unchanged top-level blocks
/// keep their shared allocations. [`DocumentJsonCodecV2::encode_cached`] reuses those blocks' JSON,
/// so an edit re-encodes only the blocks it replaced. The output is byte-identical to
/// [`DocumentJsonCodecV2::encode`]. A cache holds clones of the blocks it describes, so an entry
/// never outlives the allocation it is keyed by. It is process-local and never document state.
#[derive(Debug, Default)]
pub struct DocumentJsonCache {
    blocks: Vec<(NodeRef, Arc<str>)>,
}

impl DocumentJsonCache {
    /// Creates an empty cache.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }
}

impl DocumentJsonCodecV2 {
    /// Encodes like [`Self::encode`], reusing the JSON of top-level blocks shared with the
    /// document `cache` last described.
    ///
    /// A document that needs revalidation, or whose encoding exceeds the codec budget, takes the
    /// uncached path and returns exactly its result.
    ///
    /// # Errors
    ///
    /// Returns the same errors as [`Self::encode`].
    pub fn encode_cached(
        &self,
        document: &Document,
        cache: &mut DocumentJsonCache,
    ) -> Result<String, DocumentV2CodecError> {
        let Some(root) = document.root().as_element() else { return self.encode(document) };
        if document.schema() != self.schema().id()
            || document.schema_fingerprint() != self.schema().fingerprint()
            || !document.is_proven_for(self.schema(), self.limits())
        {
            return self.encode(document);
        }
        let encoding = |error: serde_json::Error| {
            DocumentV2CodecError::Encoding(JsonFailure::from_serde(&error))
        };
        let previous: HashMap<usize, &Arc<str>> =
            cache.blocks.iter().map(|(block, json)| (block.allocation_address(), json)).collect();
        let mut blocks = Vec::with_capacity(root.children().len());
        let mut length = root.children().len().saturating_sub(1);
        for block in root.children() {
            let json = match previous.get(&block.allocation_address()) {
                Some(json) => Arc::clone(json),
                None => Arc::from(serde_json::to_string(&NodeEncoding(block)).map_err(encoding)?),
            };
            length = length.saturating_add(json.len());
            blocks.push((block.clone(), json));
        }
        drop(previous);
        let shell = serde_json::to_string(&DocumentShellEncodingV2(document)).map_err(encoding)?;
        length = length.saturating_add(shell.len());
        let Some(split) = shell.strip_suffix("]}}").map(str::len) else {
            return self.encode(document);
        };
        if length > self.limits().max_json_bytes() {
            cache.blocks.clear();
            return self.encode(document);
        }
        let mut json = String::with_capacity(length);
        json.push_str(&shell[..split]);
        for (index, (_, block)) in blocks.iter().enumerate() {
            if index > 0 {
                json.push(',');
            }
            json.push_str(block);
        }
        json.push_str(&shell[split..]);
        cache.blocks = blocks;
        Ok(json)
    }
}

#[cfg(test)]
mod tests {
    use std::{error::Error, sync::Arc};

    use super::DocumentJsonCache;
    use crate::{
        codec::{DocumentJsonCodec, DocumentJsonCodecV2, DocumentV2CodecError},
        document::{Document, NodeRef},
        schema::{CompiledSchema, DocumentLimits},
    };

    fn paragraph(text: &str) -> String {
        format!(
            r#"{{"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{{}},"children":[{{"kind":"text","text":{},"formats":[]}}]}}"#,
            serde_json::to_string(text).unwrap_or_default()
        )
    }

    fn document(texts: &[&str]) -> Result<Document, Box<dyn Error>> {
        let children = texts.iter().map(|text| paragraph(text)).collect::<Vec<_>>().join(",");
        let json = format!(
            r#"{{"format":"breditor/document","formatVersion":1,"schema":{{"name":"breditor/base","version":1}},"root":{{"kind":"element","type":"breditor/document","entityId":null,"properties":{{}},"children":[{children}]}}}}"#
        );
        let codec = DocumentJsonCodecV2::new(CompiledSchema::breditor_base());
        let encoded = codec
            .encode(&DocumentJsonCodec::new(CompiledSchema::breditor_base()).decode(&json)?)?;
        Ok(codec.decode(&encoded)?)
    }

    /// A document whose root holds exactly `children`, sharing their allocations.
    fn with_children(
        codec: &DocumentJsonCodecV2,
        base: &Document,
        children: Vec<NodeRef>,
    ) -> Result<Document, Box<dyn Error>> {
        let root = base.root().as_element().ok_or("root")?.try_with_children(children)?;
        Ok(Document::try_new(codec.schema(), NodeRef::element(root), codec.limits())?)
    }

    fn blocks(document: &Document) -> Result<Vec<NodeRef>, Box<dyn Error>> {
        Ok(document.root().as_element().ok_or("root")?.children().into_iter().cloned().collect())
    }

    #[test]
    fn cached_encoding_matches_and_reuses_unchanged_blocks() -> Result<(), Box<dyn Error>> {
        let first = document(&["Plain", "Quote \" and \\ slash\nline", "Emoji 🙂 and \u{1}"])?;
        // The owner codec is a clone of the schema that proved the document, as rich views use.
        let codec = DocumentJsonCodecV2::new(CompiledSchema::breditor_base());
        let proven = Document::try_new(codec.schema(), first.root().clone(), codec.limits())?;
        let codec = DocumentJsonCodecV2::new(codec.schema().clone());
        let first = proven;
        let mut cache = DocumentJsonCache::new();
        assert_eq!(codec.encode_cached(&first, &mut cache)?, codec.encode(&first)?);
        let reused = Arc::clone(&cache.blocks[2].1);

        let replacement = blocks(&document(&["Edited"])?)?;
        let [a, _, c] = <[NodeRef; 3]>::try_from(blocks(&first)?).map_err(|_| "three blocks")?;
        let edited =
            with_children(&codec, &first, vec![a.clone(), replacement[0].clone(), c.clone()])?;
        assert_eq!(codec.encode_cached(&edited, &mut cache)?, codec.encode(&edited)?);
        assert!(Arc::ptr_eq(&cache.blocks[2].1, &reused));

        for children in
            [vec![c.clone(), a.clone()], vec![a.clone(), c.clone(), a.clone()], vec![c.clone()]]
        {
            let next = with_children(&codec, &first, children)?;
            assert_eq!(codec.encode_cached(&next, &mut cache)?, codec.encode(&next)?);
        }
        Ok(())
    }

    #[test]
    fn unproven_or_oversized_documents_take_the_uncached_path() -> Result<(), Box<dyn Error>> {
        // A document proven for another schema instance is revalidated by `encode`.
        let independent = document(&["One", "Two"])?;
        let codec = DocumentJsonCodecV2::new(CompiledSchema::breditor_base());
        let mut cache = DocumentJsonCache::new();
        assert_eq!(codec.encode_cached(&independent, &mut cache)?, codec.encode(&independent)?);

        let proven = Document::try_new(codec.schema(), independent.root().clone(), codec.limits())?;
        let exact = codec.encode(&proven)?.len();
        let fits = DocumentJsonCodecV2::new(codec.schema().clone())
            .with_limits(DocumentLimits::default().with_max_json_bytes(exact));
        let proven = Document::try_new(fits.schema(), proven.root().clone(), fits.limits())?;
        assert_eq!(fits.encode_cached(&proven, &mut cache)?, fits.encode(&proven)?);
        let tight = DocumentJsonCodecV2::new(fits.schema().clone())
            .with_limits(DocumentLimits::default().with_max_json_bytes(exact - 1));
        let proven = Document::try_new(tight.schema(), proven.root().clone(), tight.limits())?;
        let cached = tight.encode_cached(&proven, &mut cache);
        assert!(matches!(cached, Err(DocumentV2CodecError::OutputTooLarge { .. })));
        assert_eq!(format!("{cached:?}"), format!("{:?}", tight.encode(&proven)));
        Ok(())
    }
}
