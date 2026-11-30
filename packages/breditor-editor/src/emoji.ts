/**
 * Borrow a local SDK editor as an opt-in emoji host (docs/EMOJI.md). The editor and its history stay owned
 * elsewhere. Emoji data is never imported here: pass a catalog built from `@breditor/editor/emoji-data` or
 * from your own dataset.
 */
import {mountRichEmojiSuggestions,mountRichEmojiShortcodes,type RichEmojiExecution,type RichEmojiShortcodeOptions,type RichEmojiShortcodes,type RichEmojiSuggestionOptions,type RichEmojiSuggestions} from "@breditor/experimental-rich-content";
import {slashCommandHost,type SlashCommandEditor} from "./slash_commands.js";

/** Mount the opt-in `:` emoji menu. Choosing publishes one guarded text replacement (one Undo step). */
export function mountEmojiSuggestions(editor:SlashCommandEditor,options:RichEmojiSuggestionOptions<RichEmojiExecution>):RichEmojiSuggestions<RichEmojiExecution>{
 return mountRichEmojiSuggestions(slashCommandHost(editor),options);
}
/** Mount the opt-in `emoji-shortcode-v1` rule: a completed `:shortcode:` becomes its emoji; one Undo restores the literal text. */
export function mountEmojiShortcodes(editor:SlashCommandEditor,options:RichEmojiShortcodeOptions<RichEmojiExecution>):RichEmojiShortcodes{
 return mountRichEmojiShortcodes(slashCommandHost(editor),options);
}
