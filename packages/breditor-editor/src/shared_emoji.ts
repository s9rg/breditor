/**
 * Borrow a shared SDK session as an opt-in emoji host (docs/EMOJI.md). The session, its history and its native
 * owner stay owned elsewhere. Each insertion is one guarded shared batch (one writer-local Undo step).
 */
import {mountSharedEmojiSuggestions,mountSharedEmojiShortcodes,type SharedEmojiShortcodeOptions,type SharedEmojiSuggestionOptions,type SharedEmojiSuggestions,type SharedSelectionPolicy} from "@breditor/collaboration";
import type {RichEmojiShortcodes} from "@breditor/experimental-rich-content";
import {sharedSlashCommandHost,type SharedSlashCommandEditor} from "./shared_slash_commands.js";

/** Mount the opt-in `:` emoji menu over a shared session. Dispose before closing the session. */
export function mountEmojiSuggestions<P extends SharedSelectionPolicy>(editor:Omit<SharedSlashCommandEditor<P>,"toolbarControls">,options:SharedEmojiSuggestionOptions):SharedEmojiSuggestions{
 return mountSharedEmojiSuggestions(sharedSlashCommandHost(editor),options);
}
/** Mount the opt-in `emoji-shortcode-v1` rule over a shared session. Dispose before closing the session. */
export function mountEmojiShortcodes<P extends SharedSelectionPolicy>(editor:Omit<SharedSlashCommandEditor<P>,"toolbarControls">,options:SharedEmojiShortcodeOptions):RichEmojiShortcodes{
 return mountSharedEmojiShortcodes(sharedSlashCommandHost(editor),options);
}
