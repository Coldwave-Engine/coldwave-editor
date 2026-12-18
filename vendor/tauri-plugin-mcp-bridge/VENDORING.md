# Debug bridge Origin hardening

This directory vendors the installed crates.io `tauri-plugin-mcp-bridge` 0.13.1 source, under its original MIT license (see `LICENSE`). Copyright remains Fireside Development, LLC. Upstream repository: https://github.com/hypothesi/mcp-server-tauri ; upstream commit `1535e31de0eb4c1a2a3c231d5d2d359f92a3fe65`, package path `packages/tauri-plugin-mcp-bridge`, as recorded in `.cargo_vcs_info.json`.

The crates.io archive checksum recorded in the workspace lockfile is `43f1ce740e913f8b1be3f3c0e86ad622a99121f64eb81f4e316fd80110224b15`. `UPSTREAM.sha256` records the unmodified installed package files. The local Cargo cache completion marker `.cargo-ok` is omitted; all other upstream package files are retained. The global Cargo cache is unchanged.

Only `src/websocket.rs` is changed: the WebSocket upgrade uses `accept_hdr_async`, rejecting every request that includes an Origin header with HTTP 403 before event subscription or command dispatch. This includes loopback, opaque (`null`), empty, mixed-case, duplicate, and non-UTF-8 Origin headers. Native MCP tools omit Origin and remain compatible. Seven asynchronous handshake tests exercise the actual Tungstenite upgrade path over Tokio duplex streams, including successful native bidirectional messages and rejected HTTP upgrades.

This is a browser-origin boundary, not authentication of local processes. A native process can omit or forge headers. The app must continue binding the debug bridge to loopback and excluding it from release builds. There is no allowlist of page origins and no special trust for local preview pages. Browser-based MCP tools sending Origin intentionally stop working.

The plugin public configuration only exposes bind address and base port, so an application-level configuration cannot install this handshake guard. A proxy would leave the direct unguarded socket reachable. The scoped vendor patch avoids token/client protocol changes and changes no Tauri core behavior.

Maintenance: retain this patch while upstream lacks equivalent protection; re-audit the handshake boundary and rerun these tests on every plugin update. Remove the vendor override when a reviewed upstream release supplies the same protection. The root workspace owns the `[patch.crates-io]` entry and lockfile update.

Verification command after the workspace override is installed: `cargo test -p tauri-plugin-mcp-bridge --lib origin_handshake_tests --offline`. On 2026-11-14, `cargo test -p tauri-plugin-mcp-bridge --lib origin_handshake_tests` passed all seven tests in the integration workspace. The initial offline attempt fetched no dependencies and stopped because a locked crate was not cached; the online rerun fetched the missing crates and passed. Native runtime qualification must additionally verify the rebuilt app accepts a no-Origin read-only request, returns 403 for a browser-Origin request, and refuses an actual preview-page WebSocket attempt.
