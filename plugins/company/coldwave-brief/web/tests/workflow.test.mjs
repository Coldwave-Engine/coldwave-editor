import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
const evidence = new URL("../../../../../target/brief-ui-evidence/", import.meta.url);
const { chromium } = createRequire(new URL("../../../../../package.json", import.meta.url))("@playwright/test");
const tokens = await readFile(new URL("../../../../../src/styles/tokens.css", import.meta.url), "utf8");
const frame = await readFile(new URL("../../../../../src/features/plugins/views/frame.ts", import.meta.url), "utf8");
const mapping = [...frame.matchAll(/"(--openidea-[^"]+)": "(--[^"]+)"/g)].map(([, a, b]) => `${a}:var(${b})`).join(";");
let browser;
before(async () => {
  await mkdir(evidence, { recursive: true });
  browser = await chromium.launch({ headless: true });
});
after(async () => {
  await browser?.close();
});
async function page(
  width = 360,
  init = { authenticated: true, seed: null, state: null, pendingWrites: [] },
  options = {},
) {
  const theme = options.theme || "dark";
  const cornerWidth = options.cornerWidth ?? 64;
  const p = await browser.newPage({
    viewport: { width, height: 720 },
    colorScheme: theme,
    locale: options.locale || "en",
  });
  p.setDefaultTimeout(5000);
  await p.route("http://brief.test/**", async (route) => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
    if (!["index.html", "app.js", "text.js", "rpc.js", "style.css"].includes(name)) return route.abort();
    let body = await readFile(new URL("../" + name, import.meta.url), "utf8");
    if (name === "index.html")
      body = body
        .replace('<html lang="en">', `<html lang="en" data-theme="${theme}">`)
        .replace(
          "</head>",
          `<style>${tokens} :root{${mapping};--openidea-corner-inset-width:${cornerWidth}px;--openidea-corner-inset-height:34px}</style></head>`,
        );
    await route.fulfill({
      body,
      contentType: name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" : "text/html",
    });
  });
  await p.addInitScript((initial) => {
    window.calls = [];
    window.fixture = { root: "/fixture", ...initial };
    window.fixture.state = JSON.parse(sessionStorage.getItem("test-brief-state") || "null") || window.fixture.state;
    let receive;
    window.emit = (message) => receive(JSON.stringify(message));
    window.reply = (id, result, error) => receive(JSON.stringify({ id, result, error, root: window.fixture.root }));
    window.openidea = {
      onMessage: (fn) => (receive = fn),
      postMessage: (raw) => {
        const c = JSON.parse(raw);
        if (c.method === "init") queueMicrotask(() => window.reply(c.id, window.fixture));
        else if (c.method === "saveState") {
          if (window.failSave) queueMicrotask(() => window.reply(c.id, null, { code: "storage", uncertain: false }));
          else {
            window.fixture.state = c.params.state;
            sessionStorage.setItem("test-brief-state", JSON.stringify(c.params.state));
            queueMicrotask(() => window.reply(c.id, { saved: true }));
          }
        } else window.calls.push(c);
      },
    };
  }, init);
  await p.goto("http://brief.test");
  return p;
}
async function reply(p, result, error) {
  await p.evaluate(
    ({ result, error }) => {
      window.reply(window.calls.at(-1).id, result, error);
    },
    { result, error },
  );
}
async function draft(p) {
  await p.getByLabel("Jira project", { exact: true }).fill("ABC");
  await p.getByLabel("What should change?").fill("Make notebook startup fast");
  await p.getByRole("button", { name: "Prepare draft", exact: true }).click();
  await reply(p, {
    kind: "draft",
    projectKey: "ABC",
    issueType: { id: "1", name: "Task" },
    draft: { title: "Startup", description: "Run Hello in under two seconds" },
  });
  await p.getByLabel("Title", { exact: true }).waitFor();
}
test("review/create/repository/agent flow requires explicit actions and sends edited ticket", async () => {
  const p = await page();
  await draft(p);
  await p.getByLabel("Title", { exact: true }).fill("Reviewed startup");
  assert.equal(await p.evaluate(() => window.calls.length), 1);
  await p.getByRole("button", { name: "Create ticket", exact: true }).dblclick();
  assert.equal(await p.evaluate(() => window.calls.filter((c) => c.method === "create").length), 1);
  assert.equal(await p.evaluate(() => window.calls.at(-1).params.ticket.title), "Reviewed startup");
  await reply(p, { key: "ABC-1", url: "https://jira.example/ABC-1" });
  await p.getByRole("button", { name: "Load repositories" }).click();
  await reply(p, { repositories: ["https://git.example/team/app"], recommended: [] });
  assert.equal(await p.getByRole("button", { name: "Start with agent" }).isDisabled(), true);
  await p.getByRole("checkbox").check();
  await p.getByRole("button", { name: "Plan with agent" }).click();
  assert.deepEqual(await p.evaluate(() => window.calls.at(-1).params), {
    confirmed: true,
    issueKey: "ABC-1",
    action: "Plan",
    repositories: ["https://git.example/team/app"],
  });
  await reply(p, { issueKey: "ABC-1", action: "Plan" });
  await p.getByRole("heading", { name: "Handed off to agent" }).waitFor();
  await p.close();
});
test("uncertain create blocks repeat and survives view reload", async () => {
  const p = await page();
  await draft(p);
  await p.getByRole("button", { name: "Create ticket", exact: true }).click();
  await reply(p, null, { code: "request_timeout" });
  await p.locator(".error").filter({ hasText: "The write outcome is unknown." }).waitFor();
  assert.equal(await p.getByRole("button", { name: "Create ticket", exact: true }).count(), 0);
  await p.reload();
  await p.getByText("A previous write may still have completed.", { exact: false }).waitFor();
  assert.equal(await p.getByRole("button", { name: "Prepare draft" }).count(), 0);
  await p.close();
});
test("clarification answers use actual API shape", async () => {
  const p = await page();
  await p.getByLabel("Jira project", { exact: true }).fill("ABC");
  await p.getByLabel("What should change?").fill("Fix startup");
  await p.getByRole("button", { name: "Prepare draft" }).click();
  await reply(p, {
    kind: "questions",
    stage: "source",
    projectKey: "ABC",
    issueType: { name: "Task" },
    questions: [{ id: "q", question: "Which platform?", options: [{ label: "Desktop" }] }],
  });
  await p.getByRole("button", { name: "Desktop", exact: true }).click();
  await p.getByRole("button", { name: "Continue", exact: true }).click();
  assert.deepEqual(await p.evaluate(() => window.calls.at(-1).params.clarifications), [
    { question: "Which platform?", answer: "Desktop", stage: "source" },
  ]);
  assert.deepEqual(await p.evaluate(() => window.calls.at(-1).params.askedStages), ["source"]);
  await p.close();
});
for (const width of [240, 360, 1280])
  test(`no horizontal overflow at ${width}px`, async () => {
    const p = await page(width);
    await draft(p);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await p.screenshot({ path: new URL(`review-${width}.png`, evidence).pathname, fullPage: true });
    await p.close();
  });

test("read failure preserves input and can retry without writes", async () => {
  const p = await page();
  await p.getByLabel("Jira project", { exact: true }).fill("ABC");
  await p.getByLabel("What should change?").fill("Preserved idea");
  await p.getByRole("button", { name: "Prepare draft" }).click();
  await reply(p, null, { code: "network_error" });
  await p.locator(".error").waitFor();
  assert.equal(await p.getByLabel("What should change?").inputValue(), "Preserved idea");
  await p.getByRole("button", { name: "Prepare draft" }).click();
  assert.deepEqual(await p.evaluate(() => window.calls.map((c) => c.method)), ["preview", "preview"]);
  await p.close();
});

test("persisted created ticket restores without creating another issue", async () => {
  const p = await page(360, {
    authenticated: true,
    pendingWrites: [],
    state: {
      step: "ticket",
      ticket: { key: "ABC-42", url: "https://jira.example/ABC-42" },
      project: "ABC",
      idea: "Persisted",
      selected: [],
    },
  });
  await p.getByRole("heading", { name: "Ticket created", exact: true }).waitFor();
  await p.getByText("ABC-42", { exact: true }).waitFor();
  assert.equal(await p.evaluate(() => window.calls.length), 0);
  assert.equal(await p.getByRole("button", { name: "Create ticket", exact: true }).count(), 0);
  await p.close();
});
test("known pre-write rejection preserves editable draft for correction", async () => {
  const p = await page();
  await draft(p);
  await p.getByRole("button", { name: "Create ticket", exact: true }).click();
  await reply(p, null, { code: "validation", uncertain: false });
  await p.locator(".error").waitFor();
  assert.equal(await p.getByRole("button", { name: "Create ticket", exact: true }).isEnabled(), true);
  assert.equal(await p.getByLabel("Title", { exact: true }).inputValue(), "Startup");
  await p.close();
});
test("durable pending writes block a fresh webview without session marker", async () => {
  const p = await page(360, { authenticated: true, pendingWrites: [{ operation: "create" }], state: null });
  await p.getByText("A previous write may still have completed.", { exact: false }).waitFor();
  assert.equal(await p.getByRole("button", { name: "Prepare draft" }).count(), 0);
  assert.equal(await p.evaluate(() => window.calls.length), 0);
  await p.close();
});
test("question retry preserves answers without duplicating clarification", async () => {
  const p = await page();
  await p.getByLabel("Jira project", { exact: true }).fill("ABC");
  await p.getByLabel("What should change?").fill("Startup");
  await p.getByRole("button", { name: "Prepare draft" }).click();
  await reply(p, {
    kind: "questions",
    stage: "source",
    projectKey: "ABC",
    issueType: { name: "Task" },
    questions: [{ id: "q", question: "Which platform?", options: [] }],
  });
  await p.getByLabel("Your answer").fill("Desktop");
  await p.getByRole("button", { name: "Continue", exact: true }).click();
  await reply(p, null, { code: "network_error" });
  await p.locator(".error").waitFor();
  assert.equal(await p.getByLabel("Your answer").inputValue(), "Desktop");
  await p.getByRole("button", { name: "Continue", exact: true }).click();
  assert.equal(await p.evaluate(() => window.calls.at(-1).params.clarifications.length), 1);
  await p.close();
});

test("requests pin root and stale responses hide the old project draft", async () => {
  const p = await page();
  await draft(p);
  await p.getByRole("button", { name: "Create ticket", exact: true }).click();
  assert.equal(await p.evaluate(() => window.calls.at(-1).root), "/fixture");
  await p.evaluate(() => window.emit({ id: window.calls.at(-1).id, root: "/other", result: { key: "OTHER-1" } }));
  await p.locator("main").getByText("The active project changed.", { exact: false }).waitFor();
  assert.equal(await p.getByText("OTHER-1", { exact: true }).count(), 0);
  await p.close();
});
test("incoming mention preserves draft until explicitly accepted", async () => {
  const p = await page();
  await draft(p);
  await p.evaluate(() =>
    window.emit({ type: "seed", root: "/fixture", seed: { text: "New request", requestId: "2" } }),
  );
  assert.equal(await p.getByLabel("Title", { exact: true }).inputValue(), "Startup");
  await p.getByRole("button", { name: "Use new request" }).click();
  assert.equal(await p.getByLabel("What should change?").inputValue(), "New request");
  await p.close();
});

test("configured token is not presented as verified until authCheck succeeds", async () => {
  const p = await page();
  await p.getByRole("button", { name: "Brief connection", exact: true }).click();
  await p.getByText("Token configured · not verified", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Check connection", exact: true }).click();
  assert.equal(await p.evaluate(() => window.calls.at(-1).method), "authCheck");
  await reply(p, { verified: true });
  await p.getByText("Connection verified", { exact: true }).waitFor();
  await p.close();
});
test("saved edited idea is not overwritten by a seed on reload", async () => {
  const p = await page(360, {
    authenticated: true,
    pendingWrites: [],
    seed: { text: "Original mention", requestId: "old" },
    state: { step: "idea", idea: "Edited idea", seedId: "old" },
  });
  assert.equal(await p.getByLabel("What should change?").inputValue(), "Edited idea");
  assert.equal(await p.getByRole("button", { name: "Use new request" }).count(), 0);
  await p.close();
});
test("a new seed on reload asks before replacing a saved idea", async () => {
  const p = await page(360, {
    authenticated: true,
    pendingWrites: [],
    seed: { text: "New mention", requestId: "new" },
    state: { step: "idea", idea: "Edited idea", seedId: "old" },
  });
  assert.equal(await p.getByLabel("What should change?").inputValue(), "Edited idea");
  await p.getByRole("button", { name: "Use new request" }).click();
  assert.equal(await p.getByLabel("What should change?").inputValue(), "New mention");
  await p.close();
});

test("missing token keeps the draft editable and can verify a newly configured token", async () => {
  const p = await page(360, {
    authenticated: false,
    seed: { text: "Offline idea", requestId: "seed" },
    state: null,
    pendingWrites: [],
  });
  assert.equal(await p.getByLabel("What should change?").count(), 1);
  assert.equal(await p.getByLabel("What should change?").inputValue(), "Offline idea");
  assert.equal(await p.getByRole("button", { name: "Prepare draft", exact: true }).isEnabled(), true);
  assert.equal(await p.getByRole("button", { name: "Check connection", exact: true }).count(), 0);
  await p.getByRole("button", { name: "Brief connection", exact: true }).click();
  await p.getByRole("button", { name: "Check connection", exact: true }).click();
  await reply(p, { verified: true });
  await p.getByText("Connection verified", { exact: true }).waitFor();
  assert.equal(await p.getByRole("button", { name: "Prepare draft", exact: true }).isEnabled(), true);
  await p.close();
});
test("expired authentication clears verified status and preserves the editable draft", async () => {
  const p = await page();
  await p.getByRole("button", { name: "Brief connection", exact: true }).click();
  await p.getByRole("button", { name: "Check connection", exact: true }).click();
  await reply(p, { verified: true });
  await p.getByLabel("Jira project", { exact: true }).fill("ABC");
  await p.getByLabel("What should change?").fill("Keep this request");
  await p.getByRole("button", { name: "Prepare draft", exact: true }).click();
  await reply(p, null, { code: "authentication", uncertain: false });
  await p.locator(".error").waitFor();
  assert.equal(await p.getByText("Connection verified", { exact: true }).count(), 0);
  assert.equal(await p.getByLabel("What should change?").inputValue(), "Keep this request");
  assert.equal(await p.getByRole("button", { name: "Prepare draft", exact: true }).isEnabled(), true);
  assert.deepEqual(await p.evaluate(() => window.calls.map((c) => c.method)), ["authCheck", "preview"]);
  await p.close();
});
test("draft storage failure is visible and blocks a service write until saving succeeds", async () => {
  const p = await page();
  await draft(p);
  await p.evaluate(() => {
    window.failSave = true;
  });
  await p.getByLabel("Title", { exact: true }).fill("Unsaved review");
  await p.getByRole("button", { name: "Create ticket", exact: true }).click();
  await p.getByRole("alert").waitFor({ timeout: 3000 });
  assert.equal(await p.evaluate(() => window.calls.filter((c) => c.method === "create").length), 0);
  await p.evaluate(() => {
    window.failSave = false;
  });
  await p.getByRole("button", { name: "Retry saving", exact: true }).click();
  await p.getByRole("button", { name: "Create ticket", exact: true }).click();
  assert.equal(await p.evaluate(() => window.calls.filter((c) => c.method === "create").length), 1);
  await p.close();
});
test("a late reply from the previous project cannot hide the reconnected draft", async () => {
  const p = await page();
  await p.getByLabel("Jira project", { exact: true }).fill("ABC");
  await p.getByLabel("What should change?").fill("Old project request");
  await p.getByRole("button", { name: "Prepare draft", exact: true }).click();
  const oldId = await p.evaluate(() => window.calls.at(-1).id);
  await p.evaluate(() => {
    window.fixture = {
      root: "/other",
      authenticated: true,
      state: { step: "idea", idea: "Other project draft" },
      pendingWrites: [],
    };
    window.emit({ type: "seed", root: "/other", seed: { text: "Other project request", requestId: "new" } });
  });
  await p.getByRole("button", { name: "Retry connection", exact: true }).click({ timeout: 3000 });
  await p.getByLabel("What should change?").waitFor();
  await p.evaluate(
    (id) =>
      window.emit({
        id,
        root: "/fixture",
        result: { kind: "draft", draft: { title: "Old result", description: "Old body" }, issueType: { name: "Task" } },
      }),
    oldId,
  );
  assert.equal(await p.getByLabel("What should change?").inputValue(), "Other project draft");
  await p.close();
});

test("edited drafts and completed ticket state survive reopening the view", async () => {
  const p = await page();
  await p.getByLabel("Jira project", { exact: true }).fill("ABC");
  await p.getByLabel("What should change?").fill("Durable edited request");
  await p.waitForFunction(
    () => JSON.parse(sessionStorage.getItem("test-brief-state") || "{}").idea === "Durable edited request",
  );
  await p.reload();
  assert.equal(await p.getByLabel("What should change?").inputValue(), "Durable edited request");
  await p.getByRole("button", { name: "Prepare draft", exact: true }).click();
  await reply(p, {
    kind: "draft",
    projectKey: "ABC",
    issueType: { name: "Task" },
    draft: { title: "Saved ticket", description: "Approved description" },
  });
  await p.getByRole("button", { name: "Create ticket", exact: true }).click();
  await reply(p, { key: "ABC-99", url: "https://jira.example/ABC-99" });
  await p.getByRole("heading", { name: "Ticket created", exact: true }).waitFor();
  await p.reload();
  await p.getByText("ABC-99", { exact: true }).waitFor();
  assert.equal(await p.evaluate(() => window.calls.length), 0);
  await p.close();
});

test("anonymous drafting opens review while account actions stay disabled", async () => {
  const p = await page(360, { authenticated: false, state: null, pendingWrites: [] });
  await p.getByRole("heading", { name: "Draft ticket", exact: true }).waitFor();
  assert.equal(await p.getByRole("button", { name: "Check connection", exact: true }).count(), 0);
  assert.equal(
    await p.getByRole("button", { name: "Brief connection", exact: true }).getAttribute("aria-expanded"),
    "false",
  );
  await draft(p);
  await p.getByLabel("Title", { exact: true }).fill("My local revision");
  assert.equal(await p.getByRole("button", { name: "Create ticket", exact: true }).isDisabled(), true);
  assert.deepEqual(await p.evaluate(() => window.calls.map((c) => c.method)), ["preview"]);
  await p.getByRole("button", { name: "Brief connection", exact: true }).click();
  await p.getByRole("button", { name: "Check connection", exact: true }).click();
  await reply(p, { verified: true, jiraLinked: true });
  await p.getByText("Connection verified", { exact: true }).waitFor();
  assert.equal(await p.getByRole("button", { name: "Create ticket", exact: true }).isEnabled(), true);
  assert.equal(await p.getByLabel("Title", { exact: true }).inputValue(), "My local revision");
  assert.equal(await p.evaluate(() => window.calls.filter((c) => c.method === "create").length), 0);
  await p.close();
});

test("anonymous project chooser changes the project only on selection and persists it", async () => {
  const p = await page(360, { authenticated: false, state: null, pendingWrites: [] });
  await p.getByLabel("Jira project", { exact: true }).fill("MANUAL");
  await p.getByLabel("What should change?").fill("Keep this idea");
  await p.getByRole("button", { name: "Choose Jira project", exact: true }).click();
  assert.equal(await p.evaluate(() => window.calls.at(-1).method), "projects");
  await reply(p, {
    projects: [
      { key: "ABC", name: "Application" },
      { key: "XYZ", name: "Operations" },
    ],
  });
  await p.getByRole("combobox", { name: "Available Jira projects" }).waitFor();
  assert.equal(await p.getByLabel("Jira project", { exact: true }).inputValue(), "MANUAL");
  await p.getByRole("combobox", { name: "Available Jira projects" }).selectOption("XYZ");
  assert.equal(await p.getByLabel("Jira project", { exact: true }).inputValue(), "XYZ");
  assert.equal(await p.getByLabel("What should change?").inputValue(), "Keep this idea");
  await p.waitForFunction(() => JSON.parse(sessionStorage.getItem("test-brief-state") || "{}").project === "XYZ");
  await p.reload();
  assert.equal(await p.getByLabel("Jira project", { exact: true }).inputValue(), "XYZ");
  assert.equal(await p.getByLabel("What should change?").inputValue(), "Keep this idea");
  assert.equal(await p.evaluate(() => window.calls.length), 0);
  await p.close();
});

test("anonymous network failures preserve the draft and retry without opening token setup", async () => {
  const p = await page(360, { authenticated: false, state: null, pendingWrites: [] });
  await p.getByLabel("Jira project", { exact: true }).fill("ABC");
  await p.getByLabel("What should change?").fill("Offline request");
  await p.getByRole("button", { name: "Choose Jira project", exact: true }).click();
  await reply(p, null, { code: "transport", uncertain: false });
  await p.locator(".error").filter({ hasText: "Check your network or VPN" }).waitFor();
  assert.equal(
    await p.getByRole("button", { name: "Brief connection", exact: true }).getAttribute("aria-expanded"),
    "false",
  );
  assert.equal(await p.getByRole("button", { name: "Check connection", exact: true }).count(), 0);
  assert.equal(await p.getByLabel("What should change?").inputValue(), "Offline request");
  await p.getByRole("button", { name: "Choose Jira project", exact: true }).click();
  await reply(p, { projects: [] });
  await p.getByText("No Jira projects were returned.", { exact: false }).waitFor();
  await p.getByRole("button", { name: "Prepare draft", exact: true }).click();
  await reply(p, null, { code: "transport", uncertain: false });
  await p.locator(".error").filter({ hasText: "Check your network or VPN" }).waitFor();
  assert.equal(await p.getByLabel("What should change?").inputValue(), "Offline request");
  await p.getByRole("button", { name: "Prepare draft", exact: true }).click();
  assert.deepEqual(await p.evaluate(() => window.calls.map((c) => c.method)), [
    "projects",
    "projects",
    "preview",
    "preview",
  ]);
  await p.close();
});

test("a stale anonymous project response cannot populate the next project's chooser", async () => {
  const p = await page(360, { authenticated: false, state: null, pendingWrites: [] });
  await p.getByRole("button", { name: "Choose Jira project", exact: true }).click();
  const oldId = await p.evaluate(() => window.calls.at(-1).id);
  await p.evaluate(() => {
    window.fixture = {
      root: "/other",
      authenticated: false,
      state: { step: "idea", project: "NEW", idea: "New project" },
      pendingWrites: [],
    };
    window.emit({ type: "seed", root: "/other", seed: { text: "New project", requestId: "new" } });
  });
  await p.getByRole("button", { name: "Retry connection", exact: true }).click();
  await p.getByLabel("Jira project", { exact: true }).waitFor();
  await p.evaluate(
    (id) => window.emit({ id, root: "/fixture", result: { projects: [{ key: "OLD", name: "Old project" }] } }),
    oldId,
  );
  assert.equal(await p.getByLabel("Jira project", { exact: true }).inputValue(), "NEW");
  assert.equal(await p.getByRole("combobox").count(), 0);
  await p.getByRole("button", { name: "Choose Jira project", exact: true }).click();
  assert.equal(await p.evaluate(() => window.calls.at(-1).root), "/other");
  await p.close();
});

for (const theme of ["light", "dark"])
  for (const width of [240, 360, 1280])
    test(`compact ${theme} layout at ${width}px preserves the incoming request choice`, async () => {
      const p = await page(
        width,
        {
          authenticated: false,
          pendingWrites: [],
          seed: { text: "Incoming request", requestId: "new" },
          state: { step: "idea", project: "ABC", idea: "Existing draft", seedId: "old" },
        },
        { theme },
      );
      assert.equal(await p.getByLabel("What should change?").inputValue(), "Existing draft");
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const prepare = await p.getByRole("button", { name: "Prepare draft", exact: true }).boundingBox();
      assert.ok(prepare.y + prepare.height < 500);
      await p.getByRole("button", { name: "Brief connection", exact: true }).click();
      await p.getByText("Basic drafts work without an access token.", { exact: true }).waitFor();
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await p.screenshot({ path: new URL(`connection-${theme}-${width}.png`, evidence).pathname, fullPage: true });
      await p.getByRole("button", { name: "Brief connection", exact: true }).click();
      await p.getByRole("button", { name: "Use new request", exact: true }).click();
      assert.equal(await p.getByLabel("What should change?").inputValue(), "Incoming request");
      await p.close();
    });

test("Chinese panel keeps matching translated controls and anonymous drafting", async () => {
  const p = await page(
    240,
    { authenticated: false, pendingWrites: [], state: null },
    { locale: "zh-CN", theme: "light" },
  );
  assert.deepEqual(
    await p.evaluate(() => Object.keys(window.briefText.en).sort()),
    await p.evaluate(() => Object.keys(window.briefText.zh).sort()),
  );
  await p.getByRole("heading", { name: "起草工单", exact: true }).waitFor();
  await p.getByRole("button", { name: "Brief 连接", exact: true }).click();
  await p.getByText("无需登录即可准备基本草稿。", { exact: true }).waitFor();
  assert.equal(await p.getByRole("button", { name: "准备草稿", exact: true }).isEnabled(), true);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await p.close();
});

for (const cornerWidth of [64, 90])
  test(`connection control avoids the ${cornerWidth}px host corner at narrow widths`, async () => {
    const p = await page(240, { authenticated: false, pendingWrites: [], state: null }, { cornerWidth });
    await p.evaluate((width) => {
      const host = document.createElement("button");
      host.type = "button";
      host.setAttribute("aria-label", "Host tool window controls");
      Object.assign(host.style, {
        position: "fixed",
        top: "0",
        right: "0",
        width: `${width}px`,
        height: "34px",
        zIndex: "99",
      });
      document.body.append(host);
    }, cornerWidth);
    const control = p.getByRole("button", { name: "Brief connection", exact: true });
    const bounds = await control.boundingBox();
    assert.ok(bounds.x + bounds.width <= 240 - cornerWidth, "Brief control must stay outside the host action inset");
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await control.click();
    await p.getByText("Basic drafts work without an access token.", { exact: true }).waitFor();
    await p.close();
  });
