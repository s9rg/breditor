/** Standard control categories shared by the menu bar (docs/EDITOR_SHELL.md) and the compact phone toolbar
 * (docs/TOOLBAR_LAYOUT.md). Plain id lists: no DOM, no controls. Unlisted admitted controls belong to Tools. */
export const richStandardControlCategories:readonly {readonly id:"edit"|"insert"|"format"|"table";readonly controls:readonly string[]}[]=Object.freeze([
 {id:"edit" as const,controls:["undo","redo","edit-inside","delete-node","remove-node"]},
 {id:"insert" as const,controls:["link","unlink","table","horizontal-rule","page-break","details","table-caption","bookmark","link-bookmark","remove-bookmark"]},
 {id:"format" as const,controls:["bold","italic","underline","strike","code","subscript","superscript","highlight","text-color","background-color","text-size","font-family","clear-inline","paragraph","heading","h1","h2","h3","blockquote","unquote","code-block","bullet","numbered","tasks","unlist","indent","outdent","list-numbering","block-alignment","block-direction","block-indent","block-line-height","reset-block-layout"]},
 {id:"table" as const,controls:["row","add-row","row-up","row-down","column","add-column","column-left","column-right","delete-row","delete-column","merge","split","header","column-width"]},
].map(category=>Object.freeze({...category,controls:Object.freeze(category.controls)})));
