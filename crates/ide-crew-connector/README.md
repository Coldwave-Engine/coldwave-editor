# Crew connector

A separate macOS 14+ process owns Crew's isolated WebKit session. The terminal can run with the IDE closed. Connect opens the configured server's own sign-in page; all other operations use a hidden native document. Cookies stay inside WebKit. The connector shares the IDE's origin/navigation policy, observer, typed chat operations and validated receipt parser from `ide-web`.

Build and package from the repository root:

```sh
cargo build -p ide-crew-connector
python3 crates/ide-crew-connector/scripts/package.py --binary target/debug/coldwave-crew-connector --output 'target/debug/Coldwave Crew Connector.app'
```

The server comes from the `COLDWAVE_CREW_SERVER` environment variable (an HTTPS origin, or HTTP on loopback). It is empty by default: with no server the connector prints `Not connected: set a server in Settings` and exits before opening a window, a profile or a connection. The sign-in window stays on that origin.

The CLI launches the bundle's executable directly with `--state-dir` and `--project` absolute directories. The private session profile is stable per canonical state directory and locked against concurrent connectors. It is separate from IDE profiles. The bundle identity is required so WebKit persistence is not tied to an anonymous development executable. Disconnect writes a private local revocation marker before attempting network logout. Failed logout stays disconnected across restarts; only a verified explicit Connect clears that marker. Account identity is always reverified rather than restored from a local cache.

Protocol types live in `ide_web::crew_connector`. Each bounded newline-delimited JSON request has version 1, a monotonically increasing positive ID and a typed command. There is no generic URL, JavaScript, header, credential or filesystem API. The helper writes only correlated replies to stdout. Connect returns `signing-in`; poll Status until authenticated or cancelled. A validated Send receipt confirms inbox acceptance, not execution. Timeout/EOF must never cause automatic submission replay. Cancelling or disconnecting does not cancel accepted Crew work. EOF and Shutdown close all native surfaces and end the process.

Offline checks:

```sh
cargo test -p ide-crew-connector
cargo test -p ide-web crew_connector
python3 crates/ide-crew-connector/scripts/smoke.py --executable 'target/debug/Coldwave Crew Connector.app/Contents/MacOS/coldwave-crew-connector'
```

The packaged smoke covers the no-server exit, EOF, typed shutdown, malformed and oversized input, concurrent profile ownership, lock release, and restart with a locally disconnected profile. It sends no Connect or Chat commands; its only Status request uses the disconnected marker and does not navigate to Crew. Unit tests use in-memory pipe inputs and policy fixtures. Real sign-in, restored-login and message delivery require separately authorized runtime verification. No account actions are performed during packaging or tests.
