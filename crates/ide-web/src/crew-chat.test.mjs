import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
const source = readFileSync(new URL("./crew-chat.js", import.meta.url), "utf8");
const origin = "https://crew.example.test";
function fixture() {
  const calls = [],
    sources = [],
    listeners = new Map(),
    inputs = [],
    dispatched = [];
  const state = {
    account: "alice",
    member: { id: "member-1", can_message: true, settings: { token: "never-return" } },
    work: {
      asks: [
        {
          id: "crw_ask1",
          kind: "capability",
          state: "open",
          text: "To message @ahmetcan.guven",
          options: ["Give it", "Not now"],
          member_id: "member-1",
          can_answer: true,
          can_dismiss: true,
          secret: "never-return",
        },
      ],
    },
    receipt: { ok: true, item_id: 7, duplicate: false },
    task: { id: "task-1", state: "RUNNING", device_id: "device-1", settings: { token: "never-return" } },
    isOwner: true,
    teams: [{ name: "team", display_name: "Our team", member: true, secrets: "never-return" }],
    models: [{ id: "model", name: "Model", token: "never-return" }],
    devices: [{ id: "device-1", name: "Mac", online: false, task_outputs: true, secret: "never-return" }],
    repos: [{ id: 42, path: "team/repo", ssh_url: "never-return" }],
    defaults: { auto_mr: true, auto_fix: true, default_model: "model", api_key: "never-return" },
    created: { id: "created-1", owner: "alice", title: "Task", state: "QUEUED", secret: "never-return" },
    surfaceState: "ready",
    hook: undefined,
  };
  class Source {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      this.closed = false;
      this.closeCount = 0;
      sources.push(this);
    }
    addEventListener(name, fn) {
      this.listeners.set(name, fn);
    }
    close() {
      this.closeCount++;
      this.closed = true;
    }
    emit(id, event) {
      this.onmessage({ lastEventId: String(id), data: JSON.stringify(event) });
    }
  }
  const window = {
    EventSource: Source,
    get __coldwaveCrewState() {
      return { state: state.surfaceState, account: state.account };
    },
    addEventListener(name, fn) {
      listeners.set(name, fn);
    },
    dispatchEvent(event) {
      dispatched.push(event);
      listeners.get(event.type)?.(event);
      return true;
    },
    async fetch(path, options) {
      calls.push({ path, options });
      const custom = await state.hook?.(path, options);
      if (custom) return custom;
      const inventory = {
        "/api/teams": state.teams,
        "/api/models": state.models,
        "/api/devices": state.devices,
        "/api/teams/team/repos": state.repos,
      };
      if (inventory[path]) return new Response(JSON.stringify(inventory[path]));
      if (path.startsWith("/api/resolved?")) return new Response(JSON.stringify({ settings: state.defaults }));
      if (path === "/api/tasks" && options.method === "POST")
        return new Response(JSON.stringify(state.created), { status: 201 });
      const body =
        path === "/api/me"
          ? { username: state.account, access_token: "never-return" }
          : path === "/api/crew/member-1"
            ? state.member
            : path === "/api/crew/member-1/work"
              ? state.work
              : path.startsWith("/api/crew/asks/") && path.endsWith("/answer")
                ? { ok: true }
                : path.endsWith("/message")
                  ? state.receipt
                  : path.startsWith("/api/tasks/")
                    ? { task: state.task, is_owner: state.isOwner }
                    : {};
      return new Response(JSON.stringify(body), { status: 200 });
    },
  };
  window.top = window;
  const context = {
    window,
    document: { querySelectorAll: () => inputs },
    location: { origin, pathname: "/crew/member-1" },
    crypto: webcrypto,
    CustomEvent: class {
      constructor(type, options) {
        this.type = type;
        this.detail = options.detail;
      }
    },
    AbortController,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    URL,
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(`(${source.trim().replace(/;$/, "")})(${JSON.stringify(origin)})`, context);
  const api = window.__coldwaveCrewChat;
  let counter = 0;
  return {
    api,
    calls,
    sources,
    state,
    inputs,
    context,
    listeners,
    dispatched,
    event: (type, detail) => window.dispatchEvent({ type, detail }),
    run: (operation, account = "alice") =>
      api.request(`request-${++counter}`, { root: "/project", account }, operation),
  };
}
const send = { kind: "send", memberId: "member-1", text: "Hello", clientId: "stable-client" };
test("installation does not send, start streams, or expose credentials", async () => {
  const f = fixture();
  assert.equal(f.calls.length, 0);
  assert.equal(f.sources.length, 0);
  const result = await f.run({ kind: "member", memberId: "member-1" });
  assert.equal(result.status, 200);
  assert.equal(JSON.stringify(result).includes("never-return"), false);
});
test("send uses same-origin cookie transport and stable client id", async () => {
  const f = fixture();
  assert.equal((await f.run(send)).status, 200);
  f.state.receipt.duplicate = true;
  assert.equal((await f.run(send)).body.duplicate, true);
  const writes = f.calls.filter((call) => call.options.method === "POST");
  assert.equal(writes.length, 2);
  for (const { path, options } of writes) {
    assert.equal(path, "/api/crew/member-1/message");
    assert.deepEqual(JSON.parse(options.body), { text: "Hello", client_id: "stable-client" });
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers["X-Crew"], "1");
  }
});
test("account change before a write rejects without posting", async () => {
  const f = fixture();
  f.state.hook = (path) => {
    if (path === "/api/crew/member-1") f.state.account = "bob";
  };
  assert.equal((await f.run(send)).status, 401);
  assert.equal(
    f.calls.some((call) => call.options.method === "POST"),
    false,
  );
});
test("member permission and identity are revalidated before send", async () => {
  for (const member of [
    { id: "member-1", can_message: false },
    { id: "other", can_message: true },
    { id: "member-1", can_message: true, archived: true },
  ]) {
    const f = fixture();
    f.state.member = member;
    assert.equal((await f.run(send)).status, 403);
    assert.equal(
      f.calls.some((call) => call.options.method === "POST"),
      false,
    );
  }
});
test("ambiguous or malformed acceptance remains an error and is not retried", async () => {
  for (const receipt of [
    { ok: true },
    { ok: true, item_id: 0, duplicate: false },
    { ok: true, item_id: 7, duplicate: "no" },
  ]) {
    const f = fixture();
    f.state.receipt = receipt;
    const result = await f.run(send);
    assert.equal(result.status, 0);
    assert.equal(result.body.code, "acceptance_unconfirmed");
    assert.equal(f.calls.filter((call) => call.options.method === "POST").length, 1);
  }
});
test("arbitrary operations, traversal and oversized UTF-8 messages cannot post", async () => {
  const f = fixture();
  for (const op of [
    { kind: "request", path: "/api/logout" },
    { ...send, memberId: "../logout" },
    { ...send, text: "文".repeat(5334) },
    { ...send, clientId: "../id" },
  ])
    assert.equal((await f.run(op)).status, 400);
  assert.equal(
    f.calls.some((call) => call.options.method === "POST"),
    false,
  );
});
test("current member selection comes from the actual composer and never sends", async () => {
  const f = fixture();
  f.context.location.pathname = "/";
  f.inputs.push({ id: "member-message-member-1", value: "Preserved unsent draft", readOnly: false, disabled: false });
  const selected = await f.run({ kind: "selection", pending: false });
  assert.equal(selected.body.memberId, "member-1");
  assert.equal(selected.body.draft, "Preserved unsent draft");
  assert.equal((await f.run({ kind: "selection", pending: true })).body, null);
  assert.equal(
    f.calls.some((call) => call.options.method === "POST"),
    false,
  );
});
test("pending selection requires an explicit handoff and preserves its draft", async () => {
  const f = fixture();
  assert.equal(f.api.select("member-1", "Draft"), true);
  const selection = await f.run({ kind: "selection", pending: true });
  assert.equal(selection.body.draft, "Draft");
  assert.equal((await f.run({ kind: "selection", pending: true })).body, null);
  assert.equal(f.api.select("../bad", "Draft"), false);
});
test("stream batches are retained until exact generation and batch acknowledgement", async () => {
  const f = fixture();
  const start = await f.run({ kind: "streamStart", taskId: "task-1", after: 4, subscriptionId: "sub-1" });
  assert.equal(start.status, 200);
  assert.equal(f.sources[0].url, "/api/tasks/task-1/events?after=4");
  f.sources[0].emit(5, { kind: "message", text: "hello", settings: { token: "never-return" } });
  f.sources[0].listeners.get("replayed")();
  const first = (await f.run({ kind: "streamPoll", subscriptionId: "sub-1" })).body;
  const second = (
    await f.run({ kind: "streamPoll", subscriptionId: "sub-1", ack: { generation: "wrong", batch: first.batch } })
  ).body;
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.events.length, 2);
  assert.equal(first.events[1].type, "replayed");
  assert.equal(JSON.stringify(first).includes("never-return"), false);
  f.sources[0].emit(6, { kind: "message", text: "next" });
  const next = (
    await f.run({
      kind: "streamPoll",
      subscriptionId: "sub-1",
      ack: { generation: first.generation, batch: first.batch },
    })
  ).body;
  assert.equal(next.batch, first.batch + 1);
  assert.equal(next.events.length, 1);
  assert.equal(next.events[0].id, 6);
});
test("overflow retains the durable prefix until acknowledged before requesting replay", async () => {
  const f = fixture();
  await f.run({ kind: "streamStart", taskId: "task-1", after: 0, subscriptionId: "sub-1" });
  for (let i = 1; i < 203; i++) f.sources[0].emit(i, { kind: "message", text: "hello" });
  const first = await f.run({ kind: "streamPoll", subscriptionId: "sub-1" });
  assert.equal(first.status, 200);
  assert.equal(first.body.events.length, 200);
  assert.equal(first.body.events.at(-1).id, 200);
  const repeated = await f.run({ kind: "streamPoll", subscriptionId: "sub-1" });
  assert.equal(JSON.stringify(repeated), JSON.stringify(first));
  const result = await f.run({
    kind: "streamPoll",
    subscriptionId: "sub-1",
    ack: { generation: first.body.generation, batch: first.body.batch },
  });
  assert.equal(result.status, 409);
  assert.equal(result.body.code, "resync_required");
  assert.equal(f.sources[0].closeCount, 1);
});
test("a 450-event burst eventually replays every durable event across bounded reconnects", async () => {
  const f = fixture(),
    received = [];
  let cursor = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const subscriptionId = `burst-${attempt}`;
    await f.run({ kind: "streamStart", taskId: "task-1", after: cursor, subscriptionId });
    const source = f.sources.at(-1);
    for (let id = cursor + 1; id <= 450; id++)
      source.emit(id, { kind: "text", text: `event ${id}`, part_id: String(id) });
    source.listeners.get("replayed")();
    const first = await f.run({ kind: "streamPoll", subscriptionId });
    assert.equal(first.status, 200);
    for (const event of first.body.events)
      if (event.type === "event") {
        received.push(event.id);
        cursor = event.id;
      }
    const next = await f.run({
      kind: "streamPoll",
      subscriptionId,
      ack: { generation: first.body.generation, batch: first.body.batch },
    });
    if (attempt < 2) {
      assert.equal(next.status, 409);
      assert.equal(next.body.code, "resync_required");
      source.emit(999, { kind: "text", text: "late" });
      source.onerror();
    } else {
      assert.equal(first.body.events.at(-1).type, "replayed");
      assert.equal(next.status, 200);
      await f.run({ kind: "streamStop", subscriptionId });
    }
    assert.equal(source.closeCount, 1);
  }
  assert.deepEqual(
    received,
    Array.from({ length: 450 }, (_, index) => index + 1),
  );
});
test("overflow drains both an outstanding retained batch and its queued successor", async () => {
  const f = fixture();
  const subscriptionId = "retained-overflow";
  await f.run({ kind: "streamStart", taskId: "task-1", after: 0, subscriptionId });
  f.sources[0].emit(1, { kind: "text", text: "first" });
  const first = (await f.run({ kind: "streamPoll", subscriptionId })).body;
  for (let id = 2; id <= 203; id++) f.sources[0].emit(id, { kind: "text", text: "next" });
  assert.equal((await f.run({ kind: "streamPoll", subscriptionId })).body.batch, first.batch);
  const second = (
    await f.run({ kind: "streamPoll", subscriptionId, ack: { generation: first.generation, batch: first.batch } })
  ).body;
  assert.equal(second.events.length, 200);
  assert.equal(second.events[0].id, 2);
  assert.equal(second.events.at(-1).id, 201);
  const result = await f.run({
    kind: "streamPoll",
    subscriptionId,
    ack: { generation: second.generation, batch: second.batch },
  });
  assert.equal(result.status, 409);
  assert.equal(f.sources[0].closeCount, 1);
});
test("account changes discard streams before another batch can leave the document", async () => {
  const f = fixture();
  await f.run({ kind: "streamStart", taskId: "task-1", after: 0, subscriptionId: "sub-1" });
  f.sources[0].emit(1, { kind: "message", text: "private" });
  f.state.account = "bob";
  assert.equal((await f.run({ kind: "streamPoll", subscriptionId: "sub-1" })).status, 401);
  assert.equal(f.sources[0].closed, true);
});
test("cancellation aborts the exact request and pagehide closes streams", async () => {
  const f = fixture();
  await f.run({ kind: "streamStart", taskId: "task-1", after: 0, subscriptionId: "sub-1" });
  f.state.hook = (_path, options) =>
    new Promise((_, reject) =>
      options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }),
    );
  const promise = f.api.request("cancel-me", { account: "alice" }, send);
  f.api.cancel("cancel-me");
  assert.equal((await promise).body.code, "cancelled");
  f.listeners.get("pagehide")();
  assert.equal(f.sources[0].closed, true);
});

test("empty pending selection polling makes no server requests", async () => {
  const f = fixture();
  assert.equal((await f.run({ kind: "selection", pending: true })).body, null);
  assert.equal(f.calls.length, 0);
});
test("a pending draft never retargets across account changes", async () => {
  const f = fixture();
  assert.equal(f.api.select("member-1", "Private draft"), true);
  f.state.account = "bob";
  assert.equal((await f.run({ kind: "selection", pending: true }, "bob")).status, 401);
  assert.equal(
    f.calls.some((call) => call.options.method === "POST"),
    false,
  );
});
test("late callbacks after stop cannot populate a replacement subscription", async () => {
  const f = fixture();
  const start = { kind: "streamStart", taskId: "task-1", after: 0, subscriptionId: "sub-1" };
  await f.run(start);
  const old = f.sources[0];
  await f.run({ kind: "streamStop", subscriptionId: "sub-1" });
  await f.run(start);
  old.emit(1, { kind: "message", text: "stale" });
  old.listeners.get("replayed")();
  old.onerror();
  assert.equal((await f.run({ kind: "streamPoll", subscriptionId: "sub-1" })).body.events.length, 0);
});

test("handoff completion clears only through the local controls and never posts", async () => {
  const f = fixture(),
    completed = [];
  f.context.window.__coldwaveCrewChatControls = {
    complete: (...args) => {
      completed.push(args);
      return true;
    },
  };
  const result = await f.run({ kind: "handoffComplete", memberId: "member-1", draft: "Copied draft" });
  assert.equal(result.status, 200);
  assert.equal(result.body.cleared, true);
  assert.deepEqual(completed, [["member-1", "Copied draft"]]);
  assert.equal(
    f.calls.every((call) => call.path === "/api/me" && call.options.method === "GET"),
    true,
  );
});
test("handoff completion validates account, member id and UTF-8 draft size before local clearing", async () => {
  const f = fixture(),
    completed = [];
  f.context.window.__coldwaveCrewChatControls = { complete: (...args) => completed.push(args) };
  const operation = { kind: "handoffComplete", memberId: "member-1", draft: "Copied" };
  assert.equal((await f.run({ ...operation, memberId: "../member" })).status, 400);
  assert.equal((await f.run({ ...operation, draft: "文".repeat(5334) })).status, 400);
  f.state.account = "bob";
  assert.equal((await f.run(operation)).status, 401);
  assert.equal(completed.length, 0);
  assert.equal(
    f.calls.some((call) => call.options.method === "POST"),
    false,
  );
});
test("a newer web draft can refuse clearing without retrying or sending", async () => {
  const f = fixture();
  let attempts = 0;
  f.context.window.__coldwaveCrewChatControls = {
    complete: () => {
      attempts++;
      return false;
    },
  };
  const result = await f.run({ kind: "handoffComplete", memberId: "member-1", draft: "Copied" });
  assert.equal(result.status, 200);
  assert.equal(result.body.cleared, false);
  assert.equal(attempts, 1);
  assert.equal(
    f.calls.some((call) => call.options.method === "POST"),
    false,
  );
});

test("member search uses the fixed dashboard endpoint and returns public picker fields", async () => {
  const f = fixture();
  f.state.hook = (path) =>
    path.startsWith("/api/crew/dashboard?")
      ? new Response(JSON.stringify({ members: [f.state.member], settings: { token: "never-return" } }))
      : undefined;
  const result = await f.run({ kind: "members", query: "a&team=b" });
  assert.equal(result.status, 200);
  assert.equal(result.body.members[0].id, "member-1");
  assert.equal(result.body.members[0].can_message, true);
  assert.equal(JSON.stringify(result).includes("never-return"), false);
  assert.equal(
    f.calls.some((call) => call.path === "/api/crew/dashboard?q=a%26team%3Db"),
    true,
  );
  assert.equal(
    f.calls.some((call) => call.options.method === "POST"),
    false,
  );
});
test("member search rejects oversized UTF-8 query and invalid or over-cap result lists", async () => {
  const f = fixture();
  assert.equal((await f.run({ kind: "members", query: "文".repeat(67) })).status, 400);
  for (const members of [{}, Array.from({ length: 501 }, () => f.state.member), [{ id: "../bad" }]]) {
    f.state.hook = (path) =>
      path.startsWith("/api/crew/dashboard?") ? new Response(JSON.stringify({ members })) : undefined;
    assert.equal((await f.run({ kind: "members", query: "" })).status, 0);
  }
  assert.equal(
    f.calls.some((call) => call.options.method === "POST"),
    false,
  );
});
test("member search discards responses after an account change", async () => {
  const f = fixture();
  f.state.hook = (path) => {
    if (!path.startsWith("/api/crew/dashboard?")) return;
    f.state.account = "bob";
    return new Response(JSON.stringify({ members: [f.state.member] }));
  };
  const result = await f.run({ kind: "members", query: "" });
  assert.equal(result.status, 401);
  assert.equal(result.body.members, undefined);
});

test("an account change after accepted POST remains uncertain so its stable client id survives", async () => {
  const f = fixture();
  f.state.hook = (path) => {
    if (path !== "/api/crew/member-1/message") return;
    f.state.account = "bob";
    return new Response(JSON.stringify({ ok: true, item_id: 7, duplicate: false }));
  };
  const result = await f.run(send);
  assert.equal(result.status, 0);
  assert.equal(result.body.code, "acceptance_unconfirmed");
  assert.equal(f.calls.filter((call) => call.options.method === "POST").length, 1);
});

const taskSend = { kind: "taskSend", taskId: "task-1", text: "Follow up", mode: "message" };
const taskAnswer = { kind: "taskAnswer", taskId: "task-1", askId: "ask-1", answers: [["Yes"], ["Other details"]] };
const posts = (f) => f.calls.filter((call) => call.options.method === "POST");
const taskEvent = (f, kind = "crew:task-created", taskId = "task-1") => f.event(kind, { version: 1, taskId });
const pendingTask = (f) => f.run({ kind: "selection", pending: true });
const acknowledgeTask = (f, body) =>
  f.run({ kind: "taskHandoffComplete", taskId: body.taskId, handoffId: body.handoffId });
test("task creation queues a validated handoff until the host acknowledges its exact token", async () => {
  const f = fixture();
  taskEvent(f);
  assert.equal(f.calls.length, 0);
  const first = (await pendingTask(f)).body;
  assert.equal(first.kind, "task");
  assert.equal(first.taskId, "task-1");
  assert.equal(first.account, "alice");
  assert.equal(typeof first.handoffId, "string");
  assert.equal((await pendingTask(f)).body.handoffId, first.handoffId);
  assert.equal((await acknowledgeTask(f, { ...first, handoffId: "wrong" })).body.cleared, false);
  assert.equal((await pendingTask(f)).body.handoffId, first.handoffId);
  assert.equal((await acknowledgeTask(f, first)).body.cleared, true);
  assert.equal((await pendingTask(f)).body, null);
  assert.equal(posts(f).length, 0);
});
test("created notifications deduplicate while deliberate reopen requests remain available", async () => {
  const f = fixture();
  taskEvent(f);
  taskEvent(f);
  const first = (await pendingTask(f)).body;
  await acknowledgeTask(f, first);
  taskEvent(f);
  assert.equal((await pendingTask(f)).body, null);
  taskEvent(f, "crew:open-task");
  const reopened = (await pendingTask(f)).body;
  assert.notEqual(reopened.handoffId, first.handoffId);
  assert.equal(reopened.taskId, first.taskId);
});
test("task notification validation and bounded queue cannot widen document or account scope", async () => {
  const f = fixture();
  for (const detail of [{ taskId: "task-1" }, { version: 2, taskId: "task-1" }, { version: 1, taskId: "../logout" }])
    f.event("crew:task-created", detail);
  f.state.surfaceState = "signedOut";
  taskEvent(f);
  f.state.surfaceState = "ready";
  f.context.window.top = {};
  taskEvent(f);
  f.context.window.top = f.context.window;
  f.context.location.origin = "https://example.com";
  taskEvent(f);
  f.context.location.origin = origin;
  assert.equal((await pendingTask(f)).body, null);
  f.state.hook = (path) =>
    path.startsWith("/api/tasks/") ? new Response(JSON.stringify({ task: { id: path.split("/").at(-1) } })) : undefined;
  for (let i = 0; i < 20; i++) taskEvent(f, "crew:task-created", `task-${i}`);
  for (let i = 0; i < 16; i++) {
    const selected = (await pendingTask(f)).body;
    assert.equal(selected.taskId, `task-${i}`);
    await acknowledgeTask(f, selected);
  }
  assert.equal((await pendingTask(f)).body, null);
});
test("transient task lookup failures retain handoff but revoked access removes it", async () => {
  const f = fixture();
  taskEvent(f);
  f.state.hook = (path) => (path === "/api/tasks/task-1" ? new Response("{}", { status: 503 }) : undefined);
  assert.equal((await pendingTask(f)).status, 503);
  f.state.hook = undefined;
  assert.equal((await pendingTask(f)).body.taskId, "task-1");
  f.state.hook = (path) => (path === "/api/tasks/task-1" ? new Response("{}", { status: 404 }) : undefined);
  assert.equal((await pendingTask(f)).status, 404);
  f.state.hook = undefined;
  assert.equal((await pendingTask(f)).body, null);
});
test("task handoff does not follow an account switch or a mismatched task identity", async () => {
  const f = fixture();
  taskEvent(f);
  f.state.account = "bob";
  assert.equal((await f.run({ kind: "selection", pending: true }, "bob")).status, 401);
  assert.equal((await f.run({ kind: "selection", pending: true }, "bob")).body, null);
  f.state.account = "alice";
  taskEvent(f, "crew:open-task");
  f.state.task.id = "other";
  assert.equal((await pendingTask(f)).status, 403);
  assert.equal((await pendingTask(f)).body, null);
  f.state.task.id = "task-1";
  taskEvent(f, "crew:open-task");
  f.state.hook = (path) => {
    if (path === "/api/tasks/task-1") f.state.account = "bob";
  };
  assert.equal((await pendingTask(f)).status, 401);
  assert.equal(posts(f).length, 0);
});
test("task capability handshake reports host support and resets on authentication loss", async () => {
  const f = fixture();
  f.event("crew:host-capabilities-request", { version: 1 });
  assert.equal(f.dispatched.at(-1).detail.taskChat, false);
  await f.run({ kind: "controls", enabled: true, label: "Open in IDE chat" });
  assert.equal(f.dispatched.at(-1).detail.taskChat, true);
  f.event("crew:host-capabilities-request", { version: 1 });
  assert.equal(f.dispatched.at(-1).detail.taskChat, true);
  f.state.account = "bob";
  assert.equal((await f.run({ kind: "task", taskId: "task-1" })).status, 401);
  assert.equal(f.dispatched.at(-1).detail.taskChat, false);
  assert.equal(posts(f).length, 0);
});
test("task metadata whitelists public fields and authoritative reply capabilities", async () => {
  const f = fixture();
  f.state.task.output = {
    mode: "auto",
    channel: "chat",
    reason: "never-return",
    actions: [{ secret: "never-return" }],
  };
  let result = (await f.run({ kind: "task", taskId: "task-1" })).body;
  assert.equal(result.can_message, true);
  assert.equal(result.can_answer, true);
  assert.equal(result.can_refine, false);
  assert.equal(JSON.stringify(result).includes("never-return"), false);
  assert.deepEqual(JSON.parse(JSON.stringify(result.task.output)), { mode: "auto", channel: "chat" });
  f.state.isOwner = false;
  result = (await f.run({ kind: "task", taskId: "task-1" })).body;
  assert.equal(result.can_message, false);
  assert.equal(result.can_answer, false);
  assert.equal(result.can_refine, false);
});
test("task followup and structured answers use fixed routes, typed payloads and strict receipts", async () => {
  for (const [op, payload] of [
    [taskSend, { text: "Follow up", kind: "message" }],
    [taskAnswer, { ask_id: "ask-1", answers: [["Yes"], ["Other details"]] }],
  ]) {
    const f = fixture();
    const result = await f.run(op);
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(JSON.stringify(result.body)), { ok: true });
    assert.equal(posts(f).length, 1);
    assert.equal(posts(f)[0].path, "/api/tasks/task-1/message");
    assert.deepEqual(JSON.parse(posts(f)[0].options.body), payload);
    assert.equal(posts(f)[0].options.credentials, "same-origin");
    assert.equal(posts(f)[0].options.redirect, "error");
  }
});
test("task ownership, lifecycle and account are revalidated before any write", async () => {
  for (const op of [taskSend, taskAnswer]) {
    for (const setup of [
      (f) => {
        f.state.isOwner = false;
      },
      (f) => {
        f.state.task.id = "other";
      },
      (f) => {
        f.state.task.state = "FAILED";
      },
      (f) => {
        f.state.task.state = "CANCELLED";
      },
      (f) => {
        f.state.task.device_id = null;
      },
      (f) => {
        f.state.hook = (path) => {
          if (path === "/api/tasks/task-1") f.state.account = "bob";
        };
      },
    ]) {
      const f = fixture();
      setup(f);
      assert.notEqual((await f.run(op)).status, 200);
      assert.equal(posts(f).length, 0);
    }
  }
});
test("legacy DONE open-MR followup remains available but merged and result tasks require their proper path", async () => {
  const f = fixture();
  f.state.task.state = "DONE";
  f.state.task.mrs = [{ state: "opened" }];
  assert.equal((await f.run(taskSend)).status, 200);
  assert.equal((await f.run(taskAnswer)).status, 409);
  f.state.task.merged_at = "2026-11-19T10:00:00Z";
  assert.equal((await f.run(taskSend)).status, 409);
  delete f.state.task.merged_at;
  f.state.task.mrs = [{ state: "closed" }];
  assert.equal((await f.run(taskSend)).status, 409);
  f.state.task.mrs = [{ state: "opened" }];
  f.state.task.output = { mode: "mr" };
  assert.equal((await f.run(taskSend)).status, 409);
  assert.equal(posts(f).length, 1);
});
const completedResult = (f) =>
  Object.assign(f.state.task, {
    state: "DONE",
    output: { mode: "result", channel: "chat", revision: 2 },
    result: { revision: 2 },
    result_ready: true,
    completion_reason: "result_submitted",
    finished_at: "2026-11-19T10:00:00Z",
  });
test("result refinement requires an explicit mode and an eligible completed current revision", async () => {
  const f = fixture();
  completedResult(f);
  assert.equal((await f.run({ kind: "task", taskId: "task-1" })).body.can_refine, true);
  assert.equal((await f.run(taskSend)).status, 409);
  assert.equal((await f.run({ ...taskSend, mode: "rework" })).status, 200);
  assert.deepEqual(JSON.parse(posts(f)[0].options.body), { text: "Follow up", kind: "rework" });
  for (const change of [
    (f) => {
      f.state.task.output.channel = "action";
    },
    (f) => {
      f.state.task.result.revision = 1;
    },
    (f) => {
      f.state.task.result_ready = false;
    },
    (f) => {
      f.state.task.completion_reason = "other";
    },
    (f) => {
      f.state.task.finished_at = null;
    },
    (f) => {
      f.state.task.state = "RUNNING";
    },
  ]) {
    const g = fixture();
    completedResult(g);
    change(g);
    assert.equal((await g.run({ ...taskSend, mode: "rework" })).status, 409);
    assert.equal(posts(g).length, 0);
  }
});
test("task writes reject arbitrary modes, crew approvals and oversized structured input before POST", async () => {
  const f = fixture();
  for (const op of [
    { ...taskSend, mode: "other" },
    { ...taskSend, mode: undefined },
    { ...taskSend, text: "文".repeat(5334) },
    { ...taskAnswer, askId: "../ask" },
    { ...taskAnswer, askId: "crw_approval" },
    { ...taskAnswer, answers: "Yes" },
    { ...taskAnswer, answers: [[1]] },
    { ...taskAnswer, answers: [["文".repeat(1334)]] },
    { ...taskAnswer, answers: Array.from({ length: 33 }, () => []) },
    { ...taskAnswer, answers: [Array.from({ length: 33 }, () => "yes")] },
    { ...taskAnswer, answers: [["a".repeat(4000), "a".repeat(4000), "a".repeat(4000), "a".repeat(4000), "x"]] },
  ])
    assert.equal((await f.run(op)).status, 400);
  assert.equal(posts(f).length, 0);
  assert.equal((await f.run({ ...taskAnswer, answers: [] })).status, 200);
});
test("ambiguous task writes are never retried, including late authentication loss", async () => {
  for (const op of [taskSend, taskAnswer]) {
    for (const failure of ["receipt", "network", "permission", "account"]) {
      const f = fixture();
      f.state.hook = (_path, options) => {
        if (options.method !== "POST") return;
        if (failure === "receipt") return new Response(JSON.stringify({ ok: "true" }));
        if (failure === "network") throw new Error("offline");
        if (failure === "permission") return new Response("{}", { status: 403 });
        f.state.account = "bob";
      };
      const result = await f.run(op);
      assert.equal(result.status, 0);
      assert.equal(result.body.code, "acceptance_unconfirmed");
      assert.equal(posts(f).length, 1);
    }
  }
});

const createDraft = { team: "team", prompt: "Implement the task", projectIds: [42], mode: "work" };
test("native task options expose only member teams and safe current inventories", async () => {
  const f = fixture();
  f.state.teams.push({ name: "view-only", member: false });
  const value = await f.run({ kind: "taskOptions" });
  assert.equal(value.status, 200);
  assert.equal(value.body.team, "team");
  assert.equal(value.body.teams.length, 1);
  assert.equal(value.body.repositories[0].id, 42);
  assert.equal(value.body.devices[0].online, false);
  assert.equal(JSON.stringify(value).includes("never-return"), false);
  assert.equal((await f.run({ kind: "taskOptions", team: "view-only" })).status, 403);
  f.state.teams = [];
  const empty = await f.run({ kind: "taskOptions" });
  assert.equal(empty.body.team, "");
  assert.equal(empty.body.repositories.length, 0);
  assert.equal(posts(f).length, 0);
});
test("all four native task sources map to the existing API without arbitrary endpoint fields", async () => {
  for (const [input, expected] of [
    [createDraft, { team: "team", prompt: "Implement the task", kind: "custom", project_ids: [42] }],
    [
      { ...createDraft, mode: "plan", source: { kind: "gitlab", issueIid: 7 }, projectIds: [42, 43] },
      { team: "team", prompt: "Implement the task", kind: "plan", project_ids: [42, 43], issue_iid: 7 },
    ],
    [
      { ...createDraft, prompt: "", source: { kind: "jira", jiraKey: "DEV-7" } },
      { team: "team", prompt: "", kind: "coding", project_ids: [42], jira_key: "DEV-7" },
    ],
    [
      {
        ...createDraft,
        source: { kind: "mr", mrUrl: "https://gitlab.example.test/team/repo/-/merge_requests/1" },
        targetBranch: "main",
        autoMr: false,
        autoFix: false,
        deviceId: "device-1",
        model: "model",
        effort: "high",
      },
      {
        team: "team",
        prompt: "Implement the task",
        kind: "adopt",
        mr_url: "https://gitlab.example.test/team/repo/-/merge_requests/1",
        auto_fix: false,
        device_id: "device-1",
        model: "model",
        effort: "high",
      },
    ],
  ]) {
    const f = fixture();
    const result = await f.run({ kind: "taskCreate", input });
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(JSON.stringify(result.body)), { id: "created-1", title: "Task", state: "QUEUED" });
    assert.equal(posts(f).length, 1);
    assert.equal(posts(f)[0].path, "/api/tasks");
    assert.deepEqual(JSON.parse(posts(f)[0].options.body), expected);
  }
});
test("creation validates membership, device ownership, model availability and current account before posting", async () => {
  for (const setup of [
    (f) => {
      f.state.teams[0].member = false;
    },
    (f) => {
      f.state.devices = [];
    },
    (f) => {
      f.state.devices[0].id = "other";
    },
    (f) => {
      f.state.models = [];
    },
    (f) => {
      f.state.hook = (path) => {
        if (path.startsWith("/api/resolved?")) f.state.account = "bob";
      };
    },
  ]) {
    const f = fixture();
    setup(f);
    const result = await f.run({ kind: "taskCreate", input: { ...createDraft, model: "model", deviceId: "device-1" } });
    assert.notEqual(result.status, 200);
    assert.equal(posts(f).length, 0);
  }
});
test("unsafe creation payloads and oversized drafts never post", async () => {
  for (const input of [
    { ...createDraft, team: "" },
    { ...createDraft, prompt: " " },
    { ...createDraft, projectIds: [0] },
    { ...createDraft, projectIds: [42, 42] },
    { ...createDraft, projectIds: [Number.MAX_SAFE_INTEGER + 1] },
    { ...createDraft, projectIds: Array.from({ length: 33 }, (_, i) => i + 1) },
    { ...createDraft, prompt: "文".repeat(5334) },
    { ...createDraft, targetBranch: "main\nother" },
    { ...createDraft, source: { kind: "gitlab", issueIid: 0 } },
    { ...createDraft, source: { kind: "toString" } },
    { ...createDraft, source: { kind: "jira", jiraKey: "../DEV-1" } },
    { ...createDraft, source: { kind: "describe", path: "/api/logout" } },
    { ...createDraft, mode: "plan", source: { kind: "mr", mrUrl: "https://gitlab.example.test/team/repo!1" } },
    { ...createDraft, owner: "bob" },
  ]) {
    const f = fixture();
    assert.equal((await f.run({ kind: "taskCreate", input })).status, 400);
    assert.equal(posts(f).length, 0);
  }
});
test("creation transport failures and malformed receipts stay unconfirmed and never retry", async () => {
  for (const setup of [
    (f) => {
      f.state.created = {};
    },
    (f) => {
      f.state.created.owner = "bob";
    },
    (f) => {
      f.state.created.id = "../task";
    },
    (f) => {
      f.state.hook = (path) => {
        if (path === "/api/tasks") throw new Error("lost receipt");
      };
    },
    (f) => {
      f.state.hook = (path) => {
        if (path === "/api/tasks") f.state.account = "bob";
      };
    },
  ]) {
    const f = fixture();
    setup(f);
    const result = await f.run({ kind: "taskCreate", input: createDraft });
    assert.equal(result.status, 0);
    assert.equal(result.body.code, "acceptance_unconfirmed");
    assert.equal(posts(f).length, 1);
  }
});
test("new-task handoff queues an immutable unsent draft until its exact account-bound acknowledgement", async () => {
  const f = fixture(),
    draft = { ...createDraft, source: { kind: "gitlab", issueIid: 7 } };
  f.event("crew:new-task", { version: 1, draft });
  draft.prompt = "changed after click";
  let selection = await pendingTask(f);
  assert.equal(selection.body.kind, "newTask");
  assert.equal(selection.body.draft.prompt, createDraft.prompt);
  assert.equal(selection.body.draft.source.issueIid, 7);
  const token = selection.body.handoffId;
  assert.equal((await f.run({ kind: "newTaskHandoffComplete", handoffId: "wrong" })).body.cleared, false);
  assert.equal((await pendingTask(f)).body.handoffId, token);
  f.state.hook = (path) => (path === "/api/me" ? new Response("temporary", { status: 503 }) : undefined);
  assert.equal((await pendingTask(f)).status, 503);
  f.state.hook = undefined;
  assert.equal((await pendingTask(f)).body.handoffId, token);
  assert.equal((await f.run({ kind: "newTaskHandoffComplete", handoffId: token })).body.cleared, true);
  assert.equal((await pendingTask(f)).body, null);
  f.event("crew:new-task", { version: 1 });
  selection = await pendingTask(f);
  assert.equal(selection.body.draft.prompt, "");
  assert.equal(selection.body.draft.team, "");
  assert.equal(posts(f).length, 0);
});
test("new-task events reject unsafe version/origin/frame/payload and stale accounts", async () => {
  const f = fixture();
  for (const detail of [
    { version: 2 },
    { version: 1, draft: { ...createDraft, account: "bob" } },
    { version: 1, draft: { ...createDraft, prompt: "文".repeat(5334) } },
  ])
    f.event("crew:new-task", detail);
  assert.equal((await pendingTask(f)).body, null);
  f.context.location.origin = "https://example.com";
  f.event("crew:new-task", { version: 1 });
  f.context.location.origin = origin;
  assert.equal((await pendingTask(f)).body, null);
  f.context.window.top = {};
  f.event("crew:new-task", { version: 1 });
  f.context.window.top = f.context.window;
  assert.equal((await pendingTask(f)).body, null);
  f.event("crew:new-task", { version: 1 });
  f.state.account = "bob";
  assert.equal((await pendingTask(f)).status, 401);
  assert.equal((await f.run({ kind: "selection", pending: true }, "bob")).body, null);
  assert.equal(posts(f).length, 0);
});
test("new-task queue is bounded, duplicate clicks collapse and task composer capability follows auth", async () => {
  const f = fixture();
  await f.run({ kind: "controls", enabled: true, label: "Open in IDE chat" });
  assert.equal(f.dispatched.at(-1).detail.taskComposer, true);
  f.event("crew:new-task", { version: 1 });
  f.event("crew:new-task", { version: 1 });
  for (let i = 1; i < 20; i++) f.event("crew:new-task", { version: 1, draft: { ...createDraft, prompt: String(i) } });
  let count = 0;
  while (true) {
    const selection = (await pendingTask(f)).body;
    if (!selection) break;
    count++;
    await f.run({ kind: "newTaskHandoffComplete", handoffId: selection.handoffId });
  }
  assert.equal(count, 16);
  f.state.account = "bob";
  await f.run({ kind: "taskOptions" });
  assert.equal(f.dispatched.at(-1).detail.taskComposer, false);
  assert.equal(posts(f).length, 0);
});

test("prepared source repository outside team cache keeps server authorization authoritative", async () => {
  const f = fixture();
  const result = await f.run({
    kind: "taskCreate",
    input: { ...createDraft, projectIds: [900], source: { kind: "gitlab", issueIid: 7 } },
  });
  assert.equal(result.status, 200);
  assert.equal(
    f.calls.some((call) => call.path.includes("project_id=900")),
    false,
  );
  assert.deepEqual(JSON.parse(posts(f)[0].options.body).project_ids, [900]);
});

test("member work and memberAnswer validate open ask authority and map exact answers/text/dismissal", async () => {
  const f = fixture();
  const work = await f.run({ kind: "work", memberId: "member-1" });
  assert.equal(work.status, 200);
  assert.equal(work.body.asks[0].id, "crw_ask1");
  assert.equal(work.body.asks[0].can_answer, true);
  assert.equal(JSON.stringify(work.body).includes("never-return"), false);

  for (const invalid of [
    { kind: "memberAnswer", memberId: "member-1", askId: "crw_ask1" },
    { kind: "memberAnswer", memberId: "member-1", askId: "crw_ask1", text: "   " },
    { kind: "memberAnswer", memberId: "member-1", askId: "crw_ask1", answers: [[]] },
    { kind: "memberAnswer", memberId: "member-1", askId: "crw_ask1", answers: [["a"], ["b"]] },
    { kind: "memberAnswer", memberId: "member-1", askId: "crw_ask1", answers: [["a"]], text: "b" },
    { kind: "memberAnswer", memberId: "member-1", askId: "../crw", answers: [["Give it"]] },
    { kind: "memberAnswer", memberId: "member-1", askId: "crw_ask1", text: "文".repeat(1001) },
  ]) {
    assert.equal((await f.run(invalid)).status, 400);
  }
  assert.equal(posts(f).length, 0);

  assert.equal(
    (await f.run({ kind: "memberAnswer", memberId: "member-1", askId: "crw_missing", answers: [["Give it"]] })).status,
    404,
  );
  f.state.work.asks[0].can_answer = false;
  assert.equal(
    (await f.run({ kind: "memberAnswer", memberId: "member-1", askId: "crw_ask1", answers: [["Give it"]] })).status,
    403,
  );
  f.state.work.asks[0].can_answer = true;
  f.state.work.asks[0].state = "answered";
  assert.equal(
    (await f.run({ kind: "memberAnswer", memberId: "member-1", askId: "crw_ask1", answers: [["Give it"]] })).status,
    409,
  );
  f.state.work.asks[0].state = "open";
  assert.equal(posts(f).length, 0);

  assert.equal(
    (await f.run({ kind: "memberAnswer", memberId: "member-1", askId: "crw_ask1", answers: [["Give it"]] })).status,
    200,
  );
  assert.equal(
    (await f.run({ kind: "memberAnswer", memberId: "member-1", askId: "crw_ask1", text: "Custom reply" })).status,
    200,
  );
  assert.equal(
    (await f.run({ kind: "memberAnswer", memberId: "member-1", askId: "crw_ask1", answers: [] })).status,
    200,
  );
  assert.deepEqual(
    posts(f).map((p) => [p.path, JSON.parse(p.options.body)]),
    [
      ["/api/crew/asks/crw_ask1/answer", { answers: [["Give it"]] }],
      ["/api/crew/asks/crw_ask1/answer", { text: "Custom reply" }],
      ["/api/crew/asks/crw_ask1/answer", { answers: [] }],
    ],
  );
});

test("memberAnswer derives supervisor and addressee authority when CrewAsk omits can_answer", async () => {
  const f = fixture();
  f.state.member = { id: "member-1", can_message: true, supervisor: "alice" };
  f.state.work = {
    asks: [
      {
        id: "crw_sup1",
        kind: "question",
        channel: "slack",
        to: [],
        ladder: [{ to: "@alice", state: "asked", asked_at: "2026-11-20T18:00:00Z", thread: "secret-thread" }],
        state: "open",
        text: "Which should I set up first?",
        options: [],
        member_id: "member-1",
      },
    ],
  };
  const work = await f.run({ kind: "work", memberId: "member-1" });
  assert.equal(work.status, 200);
  assert.equal(work.body.asks[0].ladder[0].to, "@alice");
  assert.equal(JSON.stringify(work.body).includes("secret-thread"), false);
  assert.equal(
    (await f.run({ kind: "memberAnswer", memberId: "member-1", askId: "crw_sup1", text: "Start with daily triage" }))
      .status,
    200,
  );
  f.state.member.supervisor = "someone-else";
  f.state.work.asks[0].ladder = [{ to: "@someone-else", state: "asked", asked_at: "2026-11-20T18:00:00Z" }];
  assert.equal(
    (await f.run({ kind: "memberAnswer", memberId: "member-1", askId: "crw_sup1", text: "Not mine" })).status,
    403,
  );
});

test("memberAvatar validates /crew-avatars paths and bounds PNG data URLs", async () => {
  const f = fixture();
  assert.equal((await f.run({ kind: "memberAvatar", memberId: "member-1", avatarUrl: "/api/me" })).status, 400);
  assert.equal(
    (await f.run({ kind: "memberAvatar", memberId: "member-1", avatarUrl: "/crew-avatars/../bad-12345678.png" }))
      .status,
    400,
  );
  const tinyPng = Uint8Array.from(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      "base64",
    ),
  );
  f.state.hook = (path) =>
    path === "/crew-avatars/member-1-a1b2c3d4.png" ? new Response(tinyPng, { status: 200 }) : undefined;
  f.context.btoa = (bin) => Buffer.from(bin, "binary").toString("base64");
  const avatar = await f.run({
    kind: "memberAvatar",
    memberId: "member-1",
    avatarUrl: "/crew-avatars/member-1-a1b2c3d4.png",
  });
  assert.equal(avatar.status, 200);
  assert.equal(avatar.body.avatarDataUrl.startsWith("data:image/png;base64,"), true);
});
