/** Root-set identity bounds shared by every whole-set format (docs/MULTIPLE_ROOTS.md); imports no parser. */
export const rootSetInterchangeLimits=Object.freeze({roots:64,labelBytes:256,attributes:32,attributeValueBytes:1024} as const);
export const rootIdPattern=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
