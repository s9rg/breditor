import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join, relative} from "node:path";
import {fileURLToPath} from "node:url";
import {afterEach, describe, expect, it, vi} from "vitest";
import {randomUuid} from "../src/random_uuid.js";

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const native = globalThis.crypto;

describe("randomUuid", () => {
 afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

 it("delegates to crypto.randomUUID with its receiver when the page is a secure context", () => {
  const spy = vi.spyOn(native, "randomUUID").mockReturnValue("00000000-0000-4000-8000-000000000000");
  expect(randomUuid()).toBe("00000000-0000-4000-8000-000000000000");
  expect(spy).toHaveBeenCalledOnce();
  expect(spy.mock.contexts[0]).toBe(native);
 });

 it("builds an RFC 4122 v4 UUID from getRandomValues on plain-HTTP pages without randomUUID", () => {
  const random = vi.spyOn(Math, "random");
  vi.stubGlobal("crypto", {getRandomValues: native.getRandomValues.bind(native)});
  expect("randomUUID" in globalThis.crypto).toBe(false);
  const ids = Array.from({length: 2048}, randomUuid);
  expect(ids.every(id => V4.test(id))).toBe(true);
  expect(new Set(ids).size).toBe(ids.length);
  expect(random).not.toHaveBeenCalled();
 });

 it("is the only caller of crypto.randomUUID in shipped package sources", () => {
  const packages = fileURLToPath(new URL("../../", import.meta.url)), callers: string[] = [];
  const walk = (directory: string): void => {
   for (const entry of readdirSync(directory, {withFileTypes: true})) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") && /\.randomUUID\s*\(/.test(readFileSync(path, "utf8"))) callers.push(relative(packages, path));
   }
  };
  for (const name of readdirSync(packages)) if (existsSync(join(packages, name, "src"))) walk(join(packages, name, "src"));
  expect(callers).toEqual(["breditor-experimental-rich-content/src/random_uuid.ts"]);
 });

 it("sets only the version and variant bits over the random bytes", () => {
  vi.stubGlobal("crypto", {getRandomValues: (bytes: Uint8Array) => bytes.fill(0xff)});
  expect(randomUuid()).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  vi.stubGlobal("crypto", {getRandomValues: (bytes: Uint8Array) => bytes.fill(0)});
  expect(randomUuid()).toBe("00000000-0000-4000-8000-000000000000");
  let next = 0;
  vi.stubGlobal("crypto", {getRandomValues: (bytes: Uint8Array) => bytes.map(() => next++)});
  expect(randomUuid()).toBe("00010203-0405-4607-8809-0a0b0c0d0e0f");
 });
});
