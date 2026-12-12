/**
 * Concrete font names that approximate the four standard family presets (1 system-ui, 2 sans-serif, 3 serif,
 * 4 monospace), shared by HTML and DOCX import so both recognize the same producer fonts: Office, Google Docs,
 * LibreOffice (Liberation, DejaVu, Carlito, Caladea), Apple (Helvetica Neue, San Francisco) and common web fonts.
 * Lowercase. DOCX import turns the monospace names into inline code; HTML import keeps them as family 4.
 */
export const systemFontNames:readonly string[]=["system-ui","-apple-system","blinkmacsystemfont","san francisco",".applesystemuifont","segoe ui"];
export const sansFontNames:readonly string[]=["sans-serif","arial","helvetica","helvetica neue","calibri","calibri light","aptos","verdana","tahoma","trebuchet ms","open sans","roboto","lato","liberation sans","dejavu sans","noto sans","carlito","arimo"];
export const serifFontNames:readonly string[]=["serif","times new roman","times","georgia","cambria","garamond","book antiqua","palatino linotype","liberation serif","dejavu serif","noto serif","tinos","caladea"];
export const monospaceFontNames:readonly string[]=["monospace","courier new","courier","consolas","menlo","monaco","lucida console","source code pro","roboto mono","liberation mono","dejavu sans mono","cousine","fira code","jetbrains mono"];
/** Lowercase name → preset 1..4. */
export const fontNamePresets:ReadonlyMap<string,number>=new Map([
  ...systemFontNames.map(f=>[f,1] as const),...sansFontNames.map(f=>[f,2] as const),
  ...serifFontNames.map(f=>[f,3] as const),...monospaceFontNames.map(f=>[f,4] as const),
]);
