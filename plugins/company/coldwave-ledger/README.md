# Ledger for Coldwave

Ledger opens Coldwave's native data workspace. It reuses the Database source store, secure credentials, native editors and query engine. PostgreSQL and ClickHouse use the existing SQL workflows; Redis keys and Couchbase documents use capability-specific readers.

The plugin declares the generic `database.workspace` native view and invokes only `db.openWorkspace` or `db.newDataSource`. It does not receive connection records, credentials, query text or results, and does not open a database connection on activation. Connect, run, cancel, edit and transaction operations remain explicit host UI actions.

Driver support and current verification are recorded separately. The initial Redis and Couchbase browsing support is read-only; SQL transactions and row editing must not be offered for those drivers. Production authentication, large datasets, remote hosts and release distribution require their own qualification.

Build with `plugins/company/build.sh` (it builds Crew, Brief and Ledger with the machine's paths taken out), then package through the normal plugin CLI. The package requires the `native-workspace-views` host feature.

The browser treats namespaces, item identifiers and continuation cursors as opaque host values. Redis scans can yield an empty page with a continuation, repeat keys or change while scanning; the UI does not fabricate totals. Prefix filters are literal and preserve whitespace. Value previews are bounded and identify truncation, binary encoding and continuation. Refresh retains visible rows and selected values; superseded requests are cancelled and ignored.

Frontend tests use synthetic sources only. Run `pnpm vitest run src/features/database src/features/plugins/views/NativeView.test.tsx src/platform/locales/textCatalog.test.ts` and `cargo test --manifest-path plugins/company/coldwave-ledger/Cargo.toml`. These are automated checks, not production authentication or release qualification.
