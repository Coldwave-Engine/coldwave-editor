# Atelier asset provenance

Inspected 14 November 2026. This records packaged asset provenance; native qualification and the emitted dependency notice audit are tracked separately.

The renderer pins `@excalidraw/excalidraw` **0.18.0**, `react` **19.1.0**, and `react-dom` **19.1.0** in its own package and lockfile. The Excalidraw package is MIT; React and React DOM are MIT. Exact license texts are preserved in `notices/Excalidraw-MIT.txt`, `react-MIT.txt`, and `react-dom-MIT.txt`. Atelier uses its own identity; these licenses do not transfer Excalidraw branding.

The upstream Excalidraw `v0.18.0` tree resolves to **817d8c553c3389650f8b4503984a6d4a5d2f0c11**. All **234 WOFF2 files (13,107,068 bytes)** installed by that package match the corresponding Git blob hashes in that exact tree. `notices/font-assets.json` records every path, byte count, SHA-256, upstream Git blob and comparison result. No font has been modified or subset by this spike.

## Font inventory

| Directory   | Packaged version / files | License evidence                                                                                                              | Spike treatment                                                                                |
| ----------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Assistant   | 3.000; four weights      | OFL 1.1; matching 2020 Assistant / 2010 Source Sans copyright, author notice pinned to commit                                 | Bundle unchanged with `Assistant-OFL.txt`                                                      |
| Cascadia    | 2005.150; one file       | OFL 1.1 in Microsoft `v2005.15/LICENSE`; exact embedded Microsoft/OFL text also preserved                                     | Bundle unchanged with `Cascadia-OFL.txt` and `Cascadia-embedded-license.txt`                   |
| ComicShanns | 1.3.0; four subsets      | Full MIT copyright/terms embedded in all four files and pinned Excalidraw source                                              | Bundle unchanged with `ComicShanns-MIT.txt`                                                    |
| Excalifont  | 1.000; seven subsets     | Full OFL 1.1 and 2024 Excalidraw copyright in pinned upstream font metadata                                                   | Bundle unchanged with `Excalifont-upstream-metadata.txt`                                       |
| Liberation  | 1.05; one file           | 2007 Ascender copyright; binary metadata refers to a separate license agreement without reproducing its terms                 | **Exclude from built output**; legacy Helvetica/Liberation fallback and export are unqualified |
| Lilita      | 1.002; two subsets       | OFL 1.1; author copyright and reserved-name information preserved in binary metadata and Google Fonts notice                  | Bundle unchanged with `Lilita-OFL.txt`                                                         |
| Nunito      | 3.602; five subsets      | OFL 1.1; 2014 Nunito Project Authors notice and packaged metadata                                                             | Bundle unchanged with `Nunito-OFL.txt`                                                         |
| Virgil      | 001.001; one file        | Full OFL 1.1 in exact font metadata, with 2011 Your Own Font Foundry copyright; author repository notice preserved separately | Bundle unchanged with `Virgil-embedded-OFL.txt` and `Virgil-OFL.txt`                           |
| Xiaolai     | 3.11; 209 subsets        | OFL 1.1 declaration and 2020 LXGW copyright in pinned Excalidraw metadata; full author OFL notice copied separately           | Bundle unchanged with `Xiaolai-upstream-metadata.txt` and `Xiaolai-OFL.txt`                    |

The reviewed output therefore contains **233 font files / 13036400 bytes**. `font-assets.json` intentionally inventories the complete source package, including the excluded Liberation file. Exclusion is a packaging decision, not a claim that Liberation is unusable. Before supporting that fallback, establish the exact binary's license and redistribution conditions or replace it with a verified font/version and qualify metrics/export compatibility. Do not apply modern Liberation 2.x licensing to this 1.05 binary by name alone.

## Evidence and reproduction

`notices/sources.json` lists primary-source URLs, pinned source revisions or tags, treatment and SHA-256 hashes for copied/extracted notices. Notices are either unmodified source files or explicitly labeled verbatim metadata extracts. `font-metadata.json` preserves the actual packaged copyright, family, version and license strings for **every font**, grouping byte-identical metadata records. This is why the older Liberation version is visible rather than hidden by a package-level MIT label.

From the repository root, after the repository and renderer's locked dependency installations:

```sh
node plugins/company/coldwave-atelier/notices/extract-font-metadata.mjs
```

The script reads WOFF2 name tables using Node's Brotli decoder and rewrites only the metadata JSON and three extracted embedded notices. It uses the repository's installed formatter for JSON layout; metadata strings and embedded notice bytes remain verbatim. It does not install fonts or change their bytes. The Git-tree comparison recorded in `font-assets.json` was performed against the GitHub tree API for the pinned Excalidraw commit, hashing each local file as a Git blob. Source fonts are from the npm package, not from a runtime CDN.

The renderer build preserves notices with the packaged assets and uses a local asset base. Its narrow, hash-guarded replacement of Excalidraw's font-CDN fallback is a JavaScript packaging adaptation; it changes no font license or font bytes and grants no additional sandbox/network authority. Network isolation and actual offline font loading remain separate runtime checks owned by the renderer probe.

## Remaining release work

The current bundle inventories 83 emitted package versions, with zero missing notices or license metadata. The builder checks supplemental notice hashes and fails on missing evidence. See [the dependency audit](notices/DEPENDENCY-AUDIT.md) for exact version/source records and the documented react-remove-scroll-bar source-version caveat. Unsupported Mermaid imports and their unused dependencies are excluded.

SVG/PNG browser checks pass using explicit full local WOFF2 embedding; the pinned adapter avoids worker and unsafe-eval fallback attempts without changing CSP. Native export behavior and glyph coverage still require qualification on supported platforms, including text whose font is absent. Recheck every notice and content hash when dependency versions change. Keep copyright and reserved font names intact.

## Project icon

`icon.svg` is an original Coldwave vector, `atelier.svg` of Coldwave's own icon set, copied byte for byte. SHA-256: `07e9bfc03d9e954417cf20f200fc657609c8eb9b438f0c750ee118a53c22d609`. It is the project icon, not an Excalidraw trademark or vendor asset.
