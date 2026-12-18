# Shared V6 journal before table-axis inheritance

The application Wasm built from `3bd1352033b07ea54577072b2f22b8c3be42e31b`
produced this journal. Writer 101 starts with two rows whose first cells have
brown fill, then appends a row through `insert_row`. The appended row in this
journal has default presentation. The reader test compares the saved bytes
after opening, then checks the appended row and its writer-local Undo and Redo.

The producer's `breditor_shared_bg.wasm` was SHA-256
`902a87f81781331c17beebb2aaf999fcfd19213a38e9f2fd69d144f8240dca9b`.

The seed binds the V6 fingerprint of that build. Rich V6 slice 10 changed the
unfrozen V6 fingerprint, so the reader test checks that these exact bytes are
refused and then opens them with the seed rebound to the current fingerprint.
