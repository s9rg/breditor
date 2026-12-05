# Breditor React SDK example

This example mounts the local rich editor through `@breditor/editor/react`.
Open the editor, edit the document and save a checkpoint. Close and reopen
the editor, or reload the same tab, to restore the saved document and its
Undo and Redo history. The read-only switch updates the live editor.

React owns the page and session controls. `BreditorEditor` owns the editable
surface and disposes the native editor on unmount. The example saves explicitly
to session storage. Hosts choose where to store checkpoints.

If the stored checkpoint cannot be read or opened, open a blank editor to
continue. The existing checkpoint stays in session storage until an explicit
save succeeds. A failed save leaves the current editor open so you can retry.

Run `npm run test:examples:frameworks:installed` from the repository root to
build and test this example with the installed SDK archives.
