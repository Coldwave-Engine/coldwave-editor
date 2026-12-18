# Crew

Plugin `coldwave.crew` is a client for a Crew server: it shows Crew members, issues and tasks in Coldwave's Crew tool window and opens a task or member conversation in the native conversation editor. The server is a separate product. This package contains no server, no sign-in service and no fixed address.

## Not connected by default

The plugin contacts nothing until a server is set.

| Setting                                | Where                               | Default |
| -------------------------------------- | ----------------------------------- | ------- |
| **Crew server** (`origin`)             | Settings → Plugins → Crew           | empty   |
| **Crew access token** (`access-token`) | Settings → Plugins → Crew → Secrets | not set |
| **Team for issue completion** (`team`) | Settings → Plugins → Crew           | empty   |

While **Crew server** is empty, the panel, the native Crew editor, the `@member` and `#issue` context providers, the **Local Crew** route and every MCP tool report `Not connected: set a server in Settings` and send no request.

The server must be an HTTPS origin with no credentials, path or query. `http://127.0.0.1:<port>` is accepted for an isolated test server. The first request to a new host asks for permission (`net:ask`).

## Connect

1. Set **Crew server** and, for the plugin's own tools, the **Crew access token**.
2. Run **Connect Crew**. The plugin reads `/api/me` with the token and stores the returned grant (user, device, scopes) for that server. The token stays in the system keychain; the panel and models never receive it.
3. The native Crew editor (macOS 14 and later) opens the configured server in an isolated web view. If the server asks for a login, its own `/login` page opens in a separate window that can only navigate within the configured origin and has no app IPC access.

**Disconnect Crew** removes the token and the stored grant. Changing the server requires **Connect Crew** again; a token is never sent to a server it was not verified against except by that explicit verification.

## What the plugin sends

Only routes on an allowlist are reachable (`src/lib.rs`, `scope`): reading the directory, teams, issues and tasks; sending a member message; answering a question; pausing or resuming a member; creating, continuing or cancelling a task. Each needs the matching scope in the grant. Writes that return an uncertain result are reported as ambiguous and are never retried automatically.

## MCP tools

`status`, `read`, `delegate`, `create_task` and `task_control`. All of them return the not-connected message while no server is set.

## Build

```sh
cargo test --manifest-path plugins/company/coldwave-crew/Cargo.toml
plugins/company/build.sh
```

`plugins/company/build.sh` builds Crew, Brief and Ledger with the machine's paths taken out
of the components and writes `dist/plugin.wasm` and its hashes in `dist/build-manifest.json`.

`web/index.html` is a prebuilt panel bundle; its source is not part of this repository. `dist/build-manifest.json` records the hashes of the checked-in artifacts.

## Limits

- Persistent isolated login for the native editor is supported on macOS 14 and later; elsewhere the native editor reports that it is unavailable.
- Member history is limited to what the server's shift endpoint returns.
- Nothing here has been verified against a live server; coverage is fixtures and mocked transport.
