# Shared V6 journal before table-axis inheritance

The application Wasm built from `dd392cf034261150e0fa343bdf5d3dd272a8676c`
produced this journal. Writer 101 starts with two rows whose first cells have
brown fill, then appends a row through `insert_row`. The appended row in this
journal has default presentation. The reader test compares the saved bytes
after opening, then checks the appended row and its writer-local Undo and Redo.

The producer's `breditor_shared_bg.wasm` was SHA-256
`44874ebe654dc3a333d5d5f7f5e24c9bf5166dce12d681d172306e05d210daec`.
