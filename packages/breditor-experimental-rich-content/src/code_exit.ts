/** The caret is at the very end of code whose last line is blank, so Enter leaves the block (double-Enter exit). */
export function codeExitFromBlankLine(code:string,offset:number):boolean{return code.length>0&&offset===code.length&&code.endsWith("\n");}
