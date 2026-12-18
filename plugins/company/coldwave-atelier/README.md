# Atelier for Coldwave

A packaged Atelier editor with local `.atelier.json` documents. It needs no account and makes no network requests. The drawing surface uses pinned Excalidraw 0.18.0 and React 19.1.0. Scripts, fonts and notices ship inside the plugin; the opaque iframe has no direct network access.

Create or open a drawing from the Atelier tool window. Draw shapes, text and images; save through the native document; undo and redo through the shared document history. Import Excalidraw files and local shape libraries. Export the whole drawing or selection as SVG, PNG or Excalidraw. Files include their image bytes and work offline.

Document actions share one compact top bar; drawing tools retain their floating toolbar. The top bar stays on one row at widths down to 240px. Save, Undo and Redo requests run in order, so Save immediately after Redo waits for the restored drawing. Cancelled gestures and history changes update the recovery checkpoint before save cleanup; recovery from another frame or a newer document version remains protected.

## AI tools

The plugin contributes `scene_read`, `scene_propose`, `scene_apply` and `scene_export`. Discover the live frame with `scene_read({})`, then use its returned opaque `target` as `documentId`. Use that frame's current generation/version as `base`; a persistent drawing ID is never routing authority. Proposals preview changes without mutating the document. The user reviews and approves in the drawing before an exact, idempotent apply. An accepted proposal is one native undo step. Export formats are `atelier`, `excalidraw`, `svg`, and `png`.

## Build and verify

From this directory, install the locked web dependencies with `pnpm --dir web-src install --frozen-lockfile --ignore-workspace --ignore-scripts`. Run `node build-package.mjs` to compile a fresh `wasm32-wasip2` component and renderer. `node build-package.mjs --renderer-only` rebuilds the renderer after verifying the existing component still matches every native input. `node build-package.mjs --check` checks the generated component, renderer output hashes, source fingerprints and package manifest/icon/schema assets. The built package is this folder; import it through **Settings → Plugins → Install from folder**. `web/`, `dist/`, and build caches are ignored generated output.

Checks:

- `cargo test --manifest-path Cargo.toml`
- `cargo clippy --manifest-path Cargo.toml --all-targets -- -D warnings`
- `pnpm --dir web-src test`
- `pnpm --dir web-src probe`
- `pnpm --dir web-src probe:header`

The browser probes use the actual packaged renderer and production frame bridge in an opaque iframe. Native document dialogs and storage are explicit fixtures. Browser evidence does not establish WKWebView acceptance. Current artifact hashes are generated in `dist/provenance.json` and `web/bundle-manifest.json`.
