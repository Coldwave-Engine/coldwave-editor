# Brief

Brief drafts tickets in the existing Coldwave conversation. Select `@Brief` in the composer, describe the request, and send. Choose a project and answer clarification questions in chat, review and edit the inline ticket card, then explicitly choose **Create ticket**. Repository selection, **Plan implementation** and **Start implementation** are separate reviewed actions. Mention selection and ordinary chat text never create a ticket or start an agent.

**Open Brief** reopens the latest project conversation without contacting the service. The former standalone form is no longer a primary view. Existing draft, ticket and receipt storage is preserved and recovered into chat on first open.

## Setup

Install the local directory `plugins/company/coldwave-brief` in a Coldwave build supporting plugin API 1.11 or newer within 1.x. Grant its declared project-read, storage, secrets, IDE-command and `net:ask` permissions.

Brief needs a server. Open the plugin's settings and set **Brief server** to the `https://` address of your Brief server (an `http://` loopback address is accepted for local development). The setting is empty by default. While it is empty every Brief action answers **Not connected: set a server in Settings**, keeps your request and draft, and makes no network request. The first request to a new server asks for your permission.

Enter the server's access token in the plugin's **Brief access token** secret. It is stored in the system keychain and is never shown to the conversation. There is no sign-in window. **Check Brief Connection** (command palette, or **Check connection** on the ticket card) verifies the token against `/api/auth/me`. Project listing, draft previews and refinements work without a token when the server allows it. Account checks, existing-ticket or code-assisted drafting, ticket creation and agent handoff require a valid token. Anonymous requests omit Authorization; an expired token produces an authentication error and is never silently retried anonymously. HTTP redirects are disabled. Token presence alone does not establish connection: the plugin checks identity again before protected operations, including Jira linkage before agent handoff.

## Native conversation

The plugin contributes the namespaced context provider `coldwave.brief.draft` with `conversation.start` and `conversation` commands. The generic host conversation adapter renders its transcript, questions and review card; the host contains no Brief workflow logic. Project listing, preview and refinement support anonymous access. A failed discovery preserves the original request, offers Retry and accepts a manually entered project key. Up to 20 project choices are shown; any valid project key remains usable. Larger service catalogs are accepted within a 96 KiB saved-catalog bound rather than failing the whole request. A failed preview offers **Change Jira project**, which refreshes the read-only picker while preserving the original request. A complete catalog can identify an unavailable key and suppress an unhelpful retry; truncated or unavailable catalogs still allow manually entered keys.

The native card shows project, issue type, editable title, description and priority, plus any additional Jira fields returned by the service. Refinement uses the composer and the saved reviewed values. Static controls and recovery messages support English and Chinese. Repository selection uses native multiple-choice questions; only service-returned repositories can be handed off. Discovery accepts a bounded catalog of up to 2,048 entries and 96 KiB of unique URLs, independently of the service's 50-selected-repository limit. Twenty choices appear per page; submitting a page adds its selection, and the review card lists all saved selections. Page navigation is local and retains selections across reloads. Plan and Start remain disabled while a selection question is open; **Use selected repositories** returns to the explicit handoff review. **Change repositories** refreshes discovery and starts a new selection.

## Persistence and write recovery

Conversations are scoped to the exact active workspace root. Every mutation carries a request ID and base revision; named card actions also carry the current card revision and explicit confirmation. Stale, cross-project or mismatched duplicate requests fail before network access. Exact retries replay the saved conversation. Null card actions save locally; read-only open/reload commands have no service effects. The original prompt and pending operation are saved before a service call. Visible snapshots omit superseded error notifications after recovery, including restored older conversations, while the complete stored event history remains intact. Current failures and ambiguous-write warnings remain visible and retain their action guards. Reload restores edited drafts and confirmed tickets without repeating an operation. Legacy state and write receipts remain separate and are never cleared during migration.

Create and handoff require `confirmed: true`. Before a mutation is sent, a pending receipt is stored durably. A completed request replays its recorded result instead of creating another ticket or handoff. Transport errors, malformed success replies and ambiguous server errors retain a pending receipt and block the same request. Check the real service before proceeding after an uncertain outcome; there is no automatic retry or recovery reset.

The current receipt identity is a hash of operation, endpoint path and body. Consequently an intentionally identical ticket request replays the original receipt. The store is bounded to 256 receipts per project and has no pruning UI yet. Server-backed operation IDs and explicit reconciliation are follow-up work; do not clear storage to retry an uncertain write.

## Build and verification

```sh
cargo test --locked --manifest-path plugins/company/coldwave-brief/Cargo.toml
cargo clippy --locked --manifest-path plugins/company/coldwave-brief/Cargo.toml --all-targets -- -D warnings
plugins/company/build.sh  # Crew, Brief and Ledger, with the machine's paths taken out
node plugins/company/coldwave-brief/build-package.mjs --check
cargo run -p ide-host --bin openidea-plugin -- check plugins/company/coldwave-brief
```

The build helper compiles the release WASM with locked dependencies, copies it to `dist/plugin.wasm`, and records the compiler versions and SHA-256 fingerprints of the source, SDK, WIT, component and package assets in `dist/provenance.json`. Its `--check` mode verifies those fingerprints without rebuilding. The host CLI check validates the manifest and links the component against the current host API without installing it or granting permissions. Legacy web assets remain under `web/` for compatibility testing; the manifest no longer contributes that view. Host mention dispatch and native conversations use the namespaced provider `coldwave.brief.draft`.

The focused Rust suite covers anonymous/authenticated headers, expired-token behavior, explicit writes and durable receipts, plus the native conversation journey: preserved offline requests, bounded project choices, clarification answers, local draft edits, refinement, stale/replayed/root-scoped requests, explicit creation, uncertain-write blocking, repository selection and fresh identity checks, legacy recovery, Chinese controls, and storage failures before network access. The focused suite includes a 554-project response, larger bounded project/repository catalogs, read-service failures without write warnings, failed-preview recovery through a different Jira project, and paged repository selection with the service's 50-selection limit. Further tests cover the empty server setting (no request, no receipt), server address validation and preserved draft retries. The older browser suite covers retained legacy assets; native host adapter/card tests and native app verification cover the current entrypoint.

All service responses in unit/browser tests are synthetic. They do not establish live authentication, Jira creation or agent execution. Protected ticket creation and agent execution still require separate authenticated qualification and explicit review.
