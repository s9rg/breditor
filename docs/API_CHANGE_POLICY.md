# V1 public API and change policy

This policy freezes the V1 source API of Breditor's JavaScript packages and
says how it may change. It covers the TypeScript and JavaScript surface only.
Wasm ABI pairing, document schemas and rich languages, history and journal
formats, and raster archives have their own promises in
[COMPATIBILITY.md](COMPATIBILITY.md).

## The frozen surface

The V1 API is every route listed below, every name each route exports, and
the declared shape of each of those names. It is recorded in three committed
snapshots:

| Package | Routes | Snapshot |
| --- | --- | --- |
| `@breditor/browser` | `.`, `/advanced`, `/autosave`, `/presentation` | [breditor-browser.api.md](api/breditor-browser.api.md) |
| `@breditor/editor` | `.`, `/autosave`, `/collaboration`, `/collaboration/react`, `/emoji-data`, `/locales/{ar,de,es,fr,uk}`, `/react`, `/static` | [breditor-editor.api.md](api/breditor-editor.api.md) |
| `@breditor/interchange` | `.`, `/docx`, `/docx-import`, `/epub`, `/portable-html`, `/portable-html-import`, `/xml` | [breditor-interchange.api.md](api/breditor-interchange.api.md) |

Each snapshot has three parts:

- **Routes.** For each route, the exported names. An export that is a renamed
  re-export appears as `exported (= declared)`.
- **Exported declarations.** For each exported name, its declaration from the
  built `.d.ts` files, with comments removed: type aliases, interfaces, classes
  including their members, function overloads, constants and enums.
- **Referenced private declarations.** These are declarations that cannot be
  imported but appear inside an exported shape. They include types that
  `@breditor/editor` takes from `@breditor/collaboration` and
  `@breditor/experimental-rich-content`. If one of them changes, a public type
  changes too, so it is part of the API.

The installed inventories in
[`scripts/fixtures/editor-consumer/source-boundary.json`](../scripts/fixtures/editor-consumer/source-boundary.json)
and
[`scripts/fixtures/interchange-consumer/interchange-source-boundary.json`](../scripts/fixtures/interchange-consumer/interchange-source-boundary.json)
record the same names, split into runtime values and type-only names. They are
generated with the snapshots. The installed package checks compare them with
packed, installed archives.

Not frozen:

- Every other package and route. This includes direct imports of
  `@breditor/collaboration`, `@breditor/experimental-*`, `@breditor/wasm` and
  the generated Wasm bindings, and paths that the package `exports` maps do not
  list. The installed checks verify that those paths are refused.
- Comments and documentation text, except a `@deprecated` tag, which the
  snapshot keeps as a `/** @deprecated */` marker. The file that declares a
  type, and the order of declarations in it, are not frozen either. Overload
  order is the exception, because it decides how calls resolve.
- Human-readable `message` strings, object identity, property enumeration
  order, stack traces and timing. [COMPATIBILITY.md](COMPATIBILITY.md#supported-01x-surface)
  already excludes these.

## Checking a change

```bash
node scripts/check-api-snapshot.mjs --build
```

`--build` rebuilds the TypeScript declarations of the browser, rich-content,
collaboration, editor and interchange packages. Without `--build`, it reads
whatever is in `dist/`. The check fails if a route, a name or a shape differs
from the snapshots or the inventories, and it prints a unified diff. A frozen
route must declare `types` and `import`, so adding an untyped route also fails.

The editor's declaration build needs the generated
`@breditor/collaboration/wasm` types. Build them once with
`node scripts/build-collaboration-runtime.mjs`. After that `--build` and the
check together take about ten seconds. Run `npm run check:api` before
opening a pull request that touches these packages. The release-candidate plan
runs it as the `v1-api-snapshot` stage. PR CI does not run it, because that
would add a Wasm build to every pull request.

If the change is intended, classify it as described below and regenerate:

```bash
node scripts/check-api-snapshot.mjs --update
```

Commit the regenerated snapshots and inventories in the same pull request as
the code. The diff of `docs/api/*.api.md` is the API review. Never edit those
files by hand.

## Change classes

Versions follow [Semantic Versioning](https://semver.org/) from `1.0.0`. Until
then, the V1 release candidates apply the same classes. A breaking change needs
an explicit decision recorded in the pull request, and it resets RC
qualification.

The two directions differ. An **input** is a value the caller gives the API:
parameters, option objects, callback return values, and interfaces the caller
implements. An **output** is a value the API gives back: return values, events,
callback arguments, and fields of states and errors. An input is safe to widen
and a non-union output is safe to narrow. The reverse breaks callers.

Two cases are stricter:

- **Unions in outputs.** Removing a member breaks callers that compare
  against it, because TypeScript reports `x === "removed"` and
  `case "removed"` as non-comparable. Adding a member breaks exhaustive
  switches. A closed output union can therefore neither grow nor shrink within
  a major version.
- **Types used in both directions.** An options or preset type that the API
  also returns is invariant: it cannot widen or narrow within a major version.

### Patch: the snapshots do not change

Bug fixes, performance work, internal refactors and documentation. Moving or
renaming a declaration file is a patch: snapshot entries are keyed by name,
and relative `import("…")` specifiers are normalized. A diff that only adds or
removes a file qualifier on two same-named private declarations is also a
patch. Rejecting
malformed, stale, foreign, oversized or otherwise invalid input that was
accepted by mistake is a fix, not a break, as in
[COMPATIBILITY.md](COMPATIBILITY.md#supported-01x-surface).

### Minor: additive, with a snapshot diff

An existing conforming consumer must compile and behave the same without
changes. Allowed:

- A new route, or a new export on an existing route.
- A new optional property on an input type.
- A new optional parameter at the end of a function or method.
- A new property or method on an output type or class instance that callers
  only read. Callers must not be expected to implement or construct that type.
- A new overload that does not change how existing calls resolve.
- Widening an input, for example accepting another literal or a larger
  numeric range.
- Deprecating with `@deprecated`, which keeps the export working and shows in
  the snapshot as a marker.

### Major: breaking, with a snapshot diff

Not allowed within `1.x`. Each of these waits for `2.0.0`:

- Removing or renaming a route or an export, including a type-only one.
- Adding a required property or parameter to an input.
- Narrowing an input type, or widening an output type. For example, an output
  field becomes optional or nullable.
- Removing a member from a closed output union, or changing a type used in
  both directions.
- Reordering overloads in a way that changes which overload an existing call
  resolves to.
- Adding a member to an interface that callers implement, such as a provider or
  adapter interface.
- Adding a variant to a closed discriminant union (`kind`, `code`, `reason`,
  `status` and similar) that an exhaustive `switch` handles. An open string
  field documented as open, such as a nested `causeCode`, is excluded.
- Changing the meaning of an existing name, literal or default, even when the
  shape stays the same.
- Changing a referenced private declaration in any of the ways above.

A deprecated export stays for at least one minor release, and its removal
waits for the next major.

## Pull request requirements

Every pull request whose snapshot diff is not empty must include:

1. An **API change** section in the description that names each change and its
   class (minor or major) and gives the reason.
2. The regenerated snapshots and inventories.
3. A `CHANGELOG.md` entry for a minor change. A major change needs an approved
   V2 decision first.

Reviewers judge the class from the snapshot diff, not from the description. A
diff that touches only referenced private declarations still changes the API.
