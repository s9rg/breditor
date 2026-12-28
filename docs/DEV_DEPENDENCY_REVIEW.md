# Development dependency review

This file records the review of development-only npm dependencies whose
license or size needs a decision. They are root `devDependencies`: no
`packages/*` manifest lists them, no shipped source imports them, and no
published package or bundle contains them.

## KaTeX and Mermaid (approved 2026-12-11)

- **Packages:** `katex` 0.19.1 (released 2026-10-23, MIT, about 4 MB) and
  `mermaid` 12.3.0 (released 2026-11-03, MIT, about 127 MB). Both are pinned
  exactly and were more than two weeks old when added.
- **Purpose:** `experiments/rich-browser/embed-renderers-real-v6.spec.mjs` runs
  the rich V6 renderer adapters (`createKatexMathRenderer`,
  `createMermaidDiagramRenderer`) against the real engines under the documented
  image policy (`img-src 'self' blob:`). The test host
  (`experiments/rich-browser/serve.mjs`) serves only their browser module,
  stylesheet and font files. Breditor itself still never bundles or loads
  either engine: a host passes its own copy to the adapters.
- **Approval:** the project owner approved installing both as pinned
  devDependencies on 2026-12-11, on the condition that they are never runtime
  dependencies and never in a shipped bundle.
- **Audit:** `npm audit` reports nothing in either package or in anything they
  added. The advisories it lists (vite, undici, vitest) were already present.

### Transitive licenses

The install added 117 packages to `package-lock.json` (MIT: 68, ISC: 33, Apache-2.0: 6, BSD-3-Clause: 6, (MPL-2.0 OR Apache-2.0): 1, EPL-2.0 OR GPL-3.0-or-later: 1, MIT (license file; no package.json field): 1, Unlicense: 1).
Four need a note:

- `elkjs` 0.12.2 (Mermaid's ELK layout): **EPL-2.0 OR GPL-3.0-or-later**.
  EPL-2.0 is weak copyleft and applies to distribution. The package is only
  installed for local tests and is never distributed in any Breditor
  artifact, so it creates no obligation. If a future change would ship Mermaid
  (or ELK) in a Breditor package, review this again.
- `dompurify` 3.5.1: MPL-2.0 OR Apache-2.0 (Apache-2.0 chosen).
- `robust-predicates` 3.0.3: Unlicense (public domain dedication).
- `khroma` 2.1.0: MIT, stated in its license file (its `package.json` has no
  `license` field).

Everything else is MIT, ISC, BSD-2-Clause, BSD-3-Clause or Apache-2.0. No
package is GPL-only, AGPL, SSPL or proprietary.

| Package | Version | License |
| --- | --- | --- |
| `@antfu/install-pkg` | 2.1.0 | MIT |
| `@braintree/sanitize-url` | 7.1.2 | MIT |
| `@chevrotain/cst-dts-gen` | 13.2.0 | Apache-2.0 |
| `@chevrotain/gast` | 13.2.0 | Apache-2.0 |
| `@chevrotain/regexp-to-ast` | 13.2.0 | Apache-2.0 |
| `@chevrotain/types` | 13.2.0 | Apache-2.0 |
| `@chevrotain/utils` | 13.2.0 | Apache-2.0 |
| `@iconify/types` | 2.0.0 | MIT |
| `@iconify/utils` | 3.1.8 | MIT |
| `@mermaid-js/parser` | 2.0.1 | MIT |
| `@types/d3` | 7.4.3 | MIT |
| `@types/d3-array` | 3.2.2 | MIT |
| `@types/d3-axis` | 3.0.6 | MIT |
| `@types/d3-brush` | 3.0.6 | MIT |
| `@types/d3-chord` | 3.0.6 | MIT |
| `@types/d3-color` | 3.1.3 | MIT |
| `@types/d3-contour` | 3.0.6 | MIT |
| `@types/d3-delaunay` | 6.0.4 | MIT |
| `@types/d3-dispatch` | 3.0.7 | MIT |
| `@types/d3-drag` | 3.0.7 | MIT |
| `@types/d3-dsv` | 3.0.7 | MIT |
| `@types/d3-ease` | 3.0.2 | MIT |
| `@types/d3-fetch` | 3.0.7 | MIT |
| `@types/d3-force` | 3.0.10 | MIT |
| `@types/d3-format` | 3.0.4 | MIT |
| `@types/d3-geo` | 3.1.1 | MIT |
| `@types/d3-hierarchy` | 3.1.7 | MIT |
| `@types/d3-interpolate` | 3.0.4 | MIT |
| `@types/d3-path` | 3.1.1 | MIT |
| `@types/d3-polygon` | 3.0.2 | MIT |
| `@types/d3-quadtree` | 3.0.6 | MIT |
| `@types/d3-random` | 3.0.4 | MIT |
| `@types/d3-scale` | 4.0.9 | MIT |
| `@types/d3-scale-chromatic` | 3.1.0 | MIT |
| `@types/d3-selection` | 3.0.14 | MIT |
| `@types/d3-shape` | 3.2.0 | MIT |
| `@types/d3-time` | 3.0.4 | MIT |
| `@types/d3-time-format` | 4.0.3 | MIT |
| `@types/d3-timer` | 3.0.2 | MIT |
| `@types/d3-transition` | 3.0.9 | MIT |
| `@types/d3-zoom` | 3.0.9 | MIT |
| `@types/geojson` | 7946.0.16 | MIT |
| `@types/trusted-types` | 2.0.7 | MIT |
| `@upsetjs/venn.js` | 2.0.0 | MIT |
| `chevrotain` | 13.2.0 | Apache-2.0 |
| `commander` | 15.1.0 | MIT |
| `commander` | 7.2.0 | MIT |
| `cose-base` | 1.0.3 | MIT |
| `cose-base` | 2.2.0 | MIT |
| `cytoscape` | 3.35.1 | MIT |
| `cytoscape-cose-bilkent` | 4.1.0 | MIT |
| `cytoscape-fcose` | 2.2.0 | MIT |
| `d3` | 7.9.2 | ISC |
| `d3-array` | 2.12.1 | BSD-3-Clause |
| `d3-array` | 3.2.5 | ISC |
| `d3-axis` | 3.0.1 | ISC |
| `d3-brush` | 3.0.1 | ISC |
| `d3-chord` | 3.0.2 | ISC |
| `d3-color` | 3.1.1 | ISC |
| `d3-contour` | 4.0.3 | ISC |
| `d3-delaunay` | 6.0.6 | ISC |
| `d3-dispatch` | 3.0.2 | ISC |
| `d3-drag` | 3.0.1 | ISC |
| `d3-dsv` | 3.0.2 | ISC |
| `d3-ease` | 3.0.2 | BSD-3-Clause |
| `d3-fetch` | 3.0.2 | ISC |
| `d3-force` | 3.0.1 | ISC |
| `d3-format` | 3.1.3 | ISC |
| `d3-geo` | 3.1.2 | ISC |
| `d3-hierarchy` | 3.1.3 | ISC |
| `d3-interpolate` | 3.0.2 | ISC |
| `d3-path` | 1.0.9 | BSD-3-Clause |
| `d3-path` | 3.1.1 | ISC |
| `d3-polygon` | 3.0.2 | ISC |
| `d3-quadtree` | 3.0.2 | ISC |
| `d3-random` | 3.0.2 | ISC |
| `d3-sankey` | 0.12.3 | BSD-3-Clause |
| `d3-scale` | 4.0.3 | ISC |
| `d3-scale-chromatic` | 3.1.1 | ISC |
| `d3-selection` | 3.0.1 | ISC |
| `d3-shape` | 1.3.7 | BSD-3-Clause |
| `d3-shape` | 3.2.1 | ISC |
| `d3-time` | 3.1.1 | ISC |
| `d3-time-format` | 4.1.1 | ISC |
| `d3-timer` | 3.0.2 | ISC |
| `d3-transition` | 3.0.2 | ISC |
| `d3-zoom` | 3.0.1 | ISC |
| `dagre-d3-es` | 7.0.14 | MIT |
| `dayjs` | 1.11.23 | MIT |
| `delaunator` | 5.1.0 | ISC |
| `dompurify` | 3.5.1 | (MPL-2.0 OR Apache-2.0) |
| `elkjs` | 0.12.2 | EPL-2.0 OR GPL-3.0-or-later |
| `es-toolkit` | 1.54.0 | MIT |
| `hachure-fill` | 0.5.2 | MIT |
| `iconv-lite` | 0.6.3 | MIT |
| `import-meta-resolve` | 4.2.0 | MIT |
| `internmap` | 1.0.1 | ISC |
| `internmap` | 2.0.3 | ISC |
| `katex` | 0.18.10 | MIT |
| `katex` | 0.19.1 | MIT |
| `khroma` | 2.1.0 | MIT (license file; no package.json field) |
| `layout-base` | 1.0.2 | MIT |
| `layout-base` | 2.0.1 | MIT |
| `lodash-es` | 4.18.1 | MIT |
| `marked` | 16.4.2 | MIT |
| `mermaid` | 12.3.0 | MIT |
| `package-manager-detector` | 1.10.0 | MIT |
| `path-data-parser` | 0.1.0 | MIT |
| `points-on-curve` | 0.2.0 | MIT |
| `points-on-path` | 0.2.1 | MIT |
| `robust-predicates` | 3.0.3 | Unlicense |
| `roughjs` | 4.6.6 | MIT |
| `rw` | 1.3.3 | BSD-3-Clause |
| `safer-buffer` | 2.1.2 | MIT |
| `stylis` | 4.4.0 | MIT |
| `tinyexec` | 1.5.1 | MIT |
| `ts-dedent` | 2.3.0 | MIT |

## Vite, undici and Vitest security updates (2026-12-28)

- **Versions:** `vite` 8.2.2 to 8.2.6, `undici` 7.29.1 to 7.30.1 and `vitest`
  5.0.0 to 5.0.3. These are the smallest published versions that clear their
  `npm audit` entries (Vite 8.2.5 was never published). `npm audit` then
  reports nothing.
- **Second Rolldown:** Vite 8.2.6 needs Rolldown 1.2.18 or later, so
  `package-lock.json` holds 1.2.18 under `node_modules/vite`. The root
  `rolldown` stays at 1.2.7, because it writes the published Wasm package.
- **Licenses:** no license is new to the lockfile. Rolldown 1.2.19 lists an
  optional WebAssembly binding that adds `tslib` (0BSD). The lockfile
  keeps Vite's copy at 1.2.18, which does not list it. If a later update moves
  it, review 0BSD first.
