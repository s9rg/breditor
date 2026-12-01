/**
 * V1 public API snapshot: the declaration shape of every export of the frozen package routes,
 * plus every private declaration those shapes reference, checked against docs/api/*.api.md.
 *
 *   node scripts/check-api-snapshot.mjs            compare built declarations with the snapshot
 *   node scripts/check-api-snapshot.mjs --update   rewrite the snapshot after an approved change
 *   node scripts/check-api-snapshot.mjs --build    rebuild the TypeScript declarations first
 *
 * Reads package.json `exports` and the built `dist/*.d.ts`; the Wasm runtimes must already be
 * built (scripts/build-rich-runtime.mjs, scripts/build-collaboration-runtime.mjs). The change
 * policy is docs/API_CHANGE_POLICY.md.
 */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, relative, resolve, sep} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const snapshotDirectory = resolve(root, "docs/api");
/** The frozen V1 surface: the packages whose routes the installed inventories review. */
export const frozenPackages = [
  {name: "@breditor/browser", directory: "packages/breditor-browser"},
  {name: "@breditor/editor", directory: "packages/breditor-editor"},
  {name: "@breditor/interchange", directory: "packages/breditor-interchange"},
];
const declarationBuilds = [
  ["npm", ["run", "build", "--workspace", "@breditor/browser"]],
  ...["experimental-rich-content", "collaboration", "editor", "interchange"]
    .map(name => [resolve(root, "node_modules/.bin/tsc"), ["-p", `packages/breditor-${name}/tsconfig.json`]]),
];

/** JSDoc tags that change the support promise and therefore stay in the snapshot. */
const keptTags = ["deprecated"];

/** Remove comments outside string and template literals (nested `${}` included), keeping a
 * `/** @tag *\/` marker for each kept JSDoc tag; drop blank lines and trailing space. */
export function stripComments(text) {
  let out = "";
  // Stack of open contexts: "`" inside a template's text, "{" inside a `${` substitution.
  const stack = [];
  for (let i = 0; i < text.length;) {
    const c = text[i], n = text[i + 1];
    if (stack.at(-1) === "`") {
      if (c === "\\") {out += text.slice(i, i + 2); i += 2; continue;}
      if (c === "`") stack.pop();
      else if (c === "$" && n === "{") {stack.push("{"); out += "${"; i += 2; continue;}
      out += c; i += 1;
    } else if (c === "/" && n === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
    } else if (c === "/" && n === "*") {
      const end = text.indexOf("*/", i + 2);
      const body = text.slice(i + 2, end < 0 ? text.length : end);
      const tags = keptTags.filter(tag => new RegExp(`@${tag}\\b`).test(body));
      if (tags.length) out += `/** ${tags.map(tag => `@${tag}`).join(" ")} */`;
      i = end < 0 ? text.length : end + 2;
    } else if (c === "\"" || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "`") {
      stack.push("`"); out += c; i += 1;
    } else {
      if (stack.at(-1) === "{" && c === "{") stack.push("{");
      else if (stack.at(-1) === "{" && c === "}") stack.pop();
      out += c; i += 1;
    }
  }
  return out.split("\n").map(line => line.trimEnd()).filter(line => line.trim() !== "").join("\n");
}

/** Relative module specifiers in `import("…")` types depend on file layout, not on the API. */
export const normalizeImportSpecifiers = text => text.replace(/import\("\.{1,2}\/[^"]*"\)/g, 'import("<package>")');

function packageRoutes({name, directory}) {
  const {exports} = JSON.parse(readFileSync(resolve(root, directory, "package.json"), "utf8"));
  const routes = [];
  for (const route of Object.keys(exports).sort()) {
    const entry = exports[route];
    // Same rule as the installed check (source-boundary.mjs): every frozen route is typed ESM.
    assert.ok(typeof entry === "object" && entry.types && entry.import,
      `${name}${route.slice(1)} must declare "types" and "import"; a frozen package cannot add an untyped route`);
    const types = resolve(root, directory, entry.types);
    assert.ok(existsSync(types), `${name}${route.slice(1)}: ${relative(root, types)} is missing; build the packages first (--build)`);
    routes.push({specifier: route === "." ? name : `${name}${route.slice(1)}`, route, types});
  }
  return routes;
}

const repositoryFile = path => {
  const real = realpathSync(path);
  const rel = relative(root, real);
  return !rel.startsWith("..") && !rel.split(sep).includes("node_modules") ? rel.split(sep).join("/") : undefined;
};

/** Text of one top-level declaration, without export/declare noise or comments. */
function declarationText(node, SyntaxKind) {
  // Start at the leading JSDoc so a kept tag such as @deprecated on the export itself is seen.
  const withDoc = target => target.getSourceFile().text.slice(target.getStart(target.getSourceFile(), true), target.getEnd());
  let text;
  if (node.kind === SyntaxKind.VariableDeclaration && node.parent?.parent?.kind === SyntaxKind.VariableStatement) {
    const statement = node.parent.parent;
    const keyword = node.parent.getText().match(/^(const|let|var)\b/)?.[1] ?? "const";
    const doc = stripComments(withDoc(statement).slice(0, statement.getStart() - statement.getStart(statement.getSourceFile(), true)));
    text = stripComments(`${doc}${doc ? "\n" : ""}${keyword} ${node.getText()};`);
  } else {
    // `export`, `declare` and `export declare` carry no shape; `export default` keeps `default`.
    text = stripComments(withDoc(node))
      .replace(/^((?:\/\*\* [^\n]*\*\/\s*)?)(?:export\s+)?(default\s+)?(?:declare\s+)?/, (_, doc, isDefault) => doc + (isDefault ?? ""));
  }
  return normalizeImportSpecifiers(text);
}

export async function observeApi() {
  const work = mkdtempSync(join(tmpdir(), "breditor-api-"));
  try {
    const packages = frozenPackages.map(pkg => ({...pkg, routes: packageRoutes(pkg)}));
    const all = packages.flatMap(pkg => pkg.routes);
    const imports = join(work, "api.mts");
    const config = join(work, "tsconfig.json");
    writeFileSync(imports, all.map(({types}, i) => `import type * as Route${i} from ${JSON.stringify(types)};`).join("\n") + "\n");
    writeFileSync(config, JSON.stringify({
      compilerOptions: {module: "NodeNext", target: "ES2022", strict: true, skipLibCheck: true, allowImportingTsExtensions: true,
        lib: ["ES2022", "DOM", "DOM.Iterable", "ESNext.Disposable"], types: []},
      files: ["api.mts"],
    }));
    const {API, SymbolFlags} = await import("typescript/unstable/sync");
    const {SyntaxKind} = await import("typescript/unstable/ast");
    const api = new API({cwd: work});
    try {
      const snapshot = api.updateSnapshot({openProjects: [config]});
      try {
        const project = snapshot.getProject(config);
        assert.ok(project, "TypeScript did not open the API project");
        const {program, checker} = project;
        const source = program.getSourceFile(imports);
        const modules = checker.getSymbolAtLocation(source.statements.map(statement => statement.moduleSpecifier));
        const resolveAlias = symbol => symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
        const nodeCache = new Map();
        const nodesOf = symbol => {
          if (!nodeCache.has(symbol.id)) nodeCache.set(symbol.id, symbol.declarations.map(handle => handle.resolve(project)).filter(Boolean));
          return nodeCache.get(symbol.id);
        };
        const topLevel = node => {
          const owner = node.kind === SyntaxKind.VariableDeclaration ? node.parent?.parent : node;
          return owner?.parent?.kind === SyntaxKind.SourceFile || owner?.kind === SyntaxKind.SourceFile;
        };
        // Public symbols: every export of every frozen route, keyed by symbol identity.
        const publicSymbols = new Map(); // id -> {symbol, routes: [{specifier, exported}]}
        for (const [index, {specifier}] of all.entries()) {
          const module = modules[index];
          assert.ok(module, `TypeScript could not resolve ${specifier}`);
          for (const exported of checker.getExportsOfModule(module)) {
            const target = resolveAlias(exported);
            assert.ok(target && !checker.isUnknownSymbol(target), `${specifier} exports unresolved ${exported.name}`);
            if (!publicSymbols.has(target.id)) publicSymbols.set(target.id, {symbol: target, routes: []});
            publicSymbols.get(target.id).routes.push({specifier, exported: exported.name});
          }
        }
        const render = symbol => nodesOf(symbol).map(node => declarationText(node, SyntaxKind)).join("\n");
        const filesOf = symbol => [...new Set(nodesOf(symbol).map(node => repositoryFile(node.getSourceFile().fileName) ?? "external"))];
        const packageOf = specifier => packages.find(pkg => pkg.routes.some(route => route.specifier === specifier)).name;
        const declaringPackage = symbol => frozenPackages.find(pkg => filesOf(symbol)[0].startsWith(`${pkg.directory}/`))?.name;
        const result = Object.fromEntries(packages.map(pkg =>
          [pkg.name, {routes: pkg.routes.map(({specifier}) => ({specifier, names: []})), declarations: [], internal: []}]));
        // Each declaration is printed once. A public one goes to the frozen package that declares it
        // if that package exports it, otherwise to the first frozen package exporting it.
        const owned = new Map(frozenPackages.map(pkg => [pkg.name, []]));
        for (const {symbol, routes: exportedAs} of publicSymbols.values()) {
          for (const {specifier, exported} of exportedAs) {
            result[packageOf(specifier)].routes.find(route => route.specifier === specifier)
              .names.push({exported, declared: symbol.name});
          }
          const exporters = frozenPackages.map(pkg => pkg.name).filter(name => exportedAs.some(({specifier}) => packageOf(specifier) === name));
          const owner = exporters.includes(declaringPackage(symbol)) ? declaringPackage(symbol) : exporters[0];
          result[owner].declarations.push({symbol, text: render(symbol)});
          owned.get(owner).push(symbol);
        }
        // Private declarations reachable from public shapes, inside repository-built declarations
        // (any workspace package, including unfrozen ones such as the rich runtime). The walk runs
        // package by package in frozenPackages order, so a private declaration belongs to the frozen
        // package that declares it, otherwise to the first package whose API reaches it at any depth;
        // adding an export to a later package never moves it.
        const seen = new Set(publicSymbols.keys());
        const referenced = symbol => {
          const identifiers = [], modules = [];
          for (const node of nodesOf(symbol)) {
            const visit = child => {
              if (child.kind === SyntaxKind.Identifier) identifiers.push(child);
              // `typeof import("./x.js")` has no identifier: follow the whole module's exports.
              if (child.kind === SyntaxKind.ImportType && !child.qualifier && child.argument?.literal) modules.push(child.argument.literal);
              child.forEachChild(visit);
            };
            node.forEachChild(visit);
          }
          const found = identifiers.length ? checker.getSymbolAtLocation(identifiers) : [];
          for (const module of modules.length ? checker.getSymbolAtLocation(modules) : []) {
            if (module) found.push(...checker.getExportsOfModule(module));
          }
          return found;
        };
        for (const pkg of frozenPackages) {
          const queue = [...owned.get(pkg.name)];
          for (let next = 0; next < queue.length; next += 1) {
            for (const found of referenced(queue[next])) {
              if (!found) continue;
              const target = resolveAlias(found);
              if (!target || seen.has(target.id) || checker.isUnknownSymbol(target)) continue;
              seen.add(target.id);
              const declarations = nodesOf(target);
              if (!declarations.length || !declarations.every(topLevel)) continue; // members, parameters, type parameters
              if (filesOf(target).includes("external")) continue; // standard library, React, other third-party types
              result[declaringPackage(target) ?? pkg.name].internal.push({symbol: target, text: render(target)});
              queue.push(target);
            }
          }
        }
        // Keys are names, so moving a file is not an API change; only a name declared by more
        // than one symbol in the same section is qualified by its files.
        for (const api of Object.values(result)) {
          for (const list of [api.declarations, api.internal]) {
            const counts = new Map();
            for (const {symbol} of list) counts.set(symbol.name, (counts.get(symbol.name) ?? 0) + 1);
            for (const entry of list) {
              entry.key = counts.get(entry.symbol.name) > 1 ? `${entry.symbol.name} (${filesOf(entry.symbol).join(", ")})` : entry.symbol.name;
              delete entry.symbol;
            }
          }
        }
        return result;
      } finally {
        snapshot.dispose();
      }
    } finally {
      api.close();
    }
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
}

const byKey = (a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
const fence = text => "```ts\n" + text + "\n```";

export function renderSnapshot(name, {routes, declarations, internal}) {
  const lines = [
    `# ${name} V1 API snapshot`,
    "",
    "Generated by `node scripts/check-api-snapshot.mjs --update`. Do not edit by hand.",
    "Changes to this file are API changes: see [the API change policy](../API_CHANGE_POLICY.md).",
    "",
    "## Routes",
  ];
  for (const {specifier, names} of routes) {
    const listed = names.map(({exported, declared}) => exported === declared ? exported : `${exported} (= ${declared})`);
    lines.push("", `### \`${specifier}\``, "", ...listed.sort().map(n => `- ${n}`));
  }
  lines.push("", "## Exported declarations");
  for (const {key, text} of [...declarations].sort(byKey)) lines.push("", `### ${key}`, "", fence(text));
  lines.push("", "## Referenced private declarations", "",
    "Not importable, but part of an exported shape: changing them changes the public API.");
  for (const {key, text} of [...internal].sort(byKey)) lines.push("", `### ${key}`, "", fence(text));
  return lines.join("\n") + "\n";
}

/** The name inventories the installed package checks compare against (source-boundary.mjs). */
export const inventories = [
  {file: "scripts/fixtures/editor-consumer/source-boundary.json", packages: ["@breditor/browser", "@breditor/editor"]},
  {file: "scripts/fixtures/interchange-consumer/interchange-source-boundary.json", packages: ["@breditor/interchange"]},
];

/** Rebuild the installed inventories' shape from the workspace builds: runtime values come from
 * importing each route's ESM entry, type-only names are the remaining declared exports. */
export async function observeInventories(observed) {
  const out = [];
  for (const {file, packages} of inventories) {
    const inventory = {};
    for (const name of packages) {
      const {directory} = frozenPackages.find(pkg => pkg.name === name);
      const {exports} = JSON.parse(readFileSync(resolve(root, directory, "package.json"), "utf8"));
      const entries = {};
      for (const route of Object.keys(exports).sort()) {
        const entry = exports[route];
        if (typeof entry !== "object" || !entry.types) continue;
        const specifier = route === "." ? name : `${name}${route.slice(1)}`;
        const values = Object.keys(await import(pathToFileURL(resolve(root, directory, entry.import)).href)).sort();
        const declared = observed[name].routes.find(r => r.specifier === specifier).names.map(n => n.exported);
        const valueSet = new Set(values);
        entries[route] = {conditions: Object.keys(entry).sort(), values,
          typeOnly: declared.filter(n => !valueSet.has(n)).sort()};
      }
      inventory[name] = entries;
    }
    out.push({file, text: JSON.stringify(inventory, null, 2) + "\n"});
  }
  return out;
}

export const snapshotFile = name => resolve(snapshotDirectory, `${name.replace(/^@/, "").replace("/", "-")}.api.md`);

async function main() {
  const flags = new Set(process.argv.slice(2));
  for (const flag of flags) assert.ok(["--update", "--build"].includes(flag), `unknown option ${flag}`);
  if (flags.has("--build")) {
    for (const [command, args] of declarationBuilds) execFileSync(command, args, {cwd: root, stdio: ["ignore", "inherit", "inherit"]});
  }
  const observed = await observeApi();
  const outputs = [
    ...Object.entries(observed).map(([name, api]) => ({file: snapshotFile(name), text: renderSnapshot(name, api)})),
    ...(await observeInventories(observed)).map(({file, text}) => ({file: resolve(root, file), text})),
  ];
  const changed = [];
  for (const {file, text} of outputs) {
    const previous = existsSync(file) ? readFileSync(file, "utf8") : undefined;
    if (previous === text) continue;
    changed.push(relative(root, file));
    if (flags.has("--update")) {
      mkdirSync(dirname(file), {recursive: true});
      writeFileSync(file, text);
    } else if (previous !== undefined) {
      const tmp = mkdtempSync(join(tmpdir(), "breditor-api-diff-"));
      const rel = relative(root, file);
      try {
        writeFileSync(join(tmp, "observed"), text);
        try {
          execFileSync("diff", ["-u", "--label", `committed/${rel}`, "--label", `built/${rel}`, file, join(tmp, "observed")],
            {stdio: ["ignore", "inherit", "inherit"]});
        } catch {/* diff exits 1 when the files differ */}
      } finally {
        rmSync(tmp, {recursive: true, force: true});
      }
    }
  }
  const counts = Object.fromEntries(Object.entries(observed).map(([name, {routes, declarations, internal}]) =>
    [name, {routes: routes.length, exports: routes.reduce((n, r) => n + r.names.length, 0), declarations: declarations.length, internal: internal.length}]));
  if (flags.has("--update")) {
    console.log(JSON.stringify({updated: changed, counts}, null, 2));
  } else if (changed.length) {
    console.error(`\nThe public API differs from the V1 snapshot in: ${changed.join(", ")}.`);
    console.error("Classify the change under docs/API_CHANGE_POLICY.md, then run with --update and commit the snapshot.");
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({apiSnapshotMatches: true, counts}));
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
