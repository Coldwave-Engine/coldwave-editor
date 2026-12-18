/**
 * The editor's speed as a person meets it, measured once on a window on the screen:
 *
 *   node scripts/measure-editor.ts --engine PATH_TO_FROST [--game DIR] [--app PATH] [--minutes 10] [--no-keys]
 *
 * A hidden window draws no frames and runs its timers once a second, so what a person waits
 * for (a key to its letter on the screen, a pick to its values) can only be timed on one that
 * shows. This is for the maintainers to run once, at the desk, and leave alone while it runs: about
 * a quarter of an hour, the window in front. It prints a table.
 *
 * Without `--app` it first builds the app it measures: the installable app with the automation
 * bridge in it (`release-build.ts --automation`), its frontend the production bundle with the
 * performance harness's probe (`vite build --mode perf`, `window.__openideaPerf`), under an
 * identifier of its own (the app's with `.measure` after it), with its own data. Before launching it
 * sees that no other copy with that identifier runs. The app runs with a home folder of its own
 * (a new folder in /tmp), so nothing of yours is read or written; the
 * game (Keepfall from the engine's repository when `--game` is not given) is copied there.
 *
 * What it measures, each several times, median and slowest of 95 in 100:
 *   typing        a key pressed in a script open in Code, to the frame its letter is painted in
 *                 (real keys, sent by System Events: the terminal running this needs
 *                 Accessibility in System Settings; without it the letters are put in by the
 *                 page, and the line says "inserted", not "typed"; `--no-keys` asks for that, and nothing
 *                 is asked of System Events)
 *   picking       a thing picked in the game's picture, to its values painted in the Inspector
 *   edit          a number changed in the Inspector, to the game's new picture painted
 *   assets        the asset browser opened, to every picture in it drawn
 *   memory        the app's memory (its own process and the page's), with the game open, and
 *                 again after `--minutes` of the game playing
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const ROOT = resolve(import.meta.dirname, "..");
/** The app's own configuration: the measured build is named after it. */
const CONFIG = JSON.parse(readFileSync(join(ROOT, "src-tauri/tauri.conf.json"), "utf8"));
const IDENTIFIER = `${CONFIG.identifier}.measure`;
const { values: args } = parseArgs({
  options: {
    app: { type: "string" },
    engine: { type: "string" },
    game: { type: "string" },
    minutes: { type: "string", default: "10" },
    "no-keys": { type: "boolean", default: false },
  },
});
const minutes = Number(args.minutes);
if (!(minutes > 0)) throw new Error("--minutes is a number of minutes over 0");
const engine = args.engine ? resolve(args.engine) : "";
if (!existsSync(engine))
  throw new Error("--engine names the engine tool (frost) to play the game with: r511 or later for Keepfall");
const gameFrom = args.game ?? resolve(ROOT, "../coldwave/docs/examples/keepfall");
if (!existsSync(join(gameFrom, "game.toml"))) throw new Error(`${gameFrom} holds no game.toml: name one with --game`);

/** The app to measure: the one named, or one built now. */
function app(): string {
  if (args.app) return resolve(args.app);
  const file = join(ROOT, "target/measure.conf.json");
  const own = {
    identifier: IDENTIFIER,
    build: { beforeBuildCommand: "node scripts/check-module-paths.ts && pnpm exec vite build --mode perf" },
    app: { windows: CONFIG.app.windows },
  };
  writeFileSync(file, `${JSON.stringify(own, null, 2)}\n`);
  const built = spawnSync(
    process.execPath,
    [join(ROOT, "scripts/release-build.ts"), "--automation", "--bundles", "app", "--config", file],
    { cwd: ROOT, stdio: "inherit" },
  );
  if (built.status !== 0) throw new Error("the app did not build");
  return join(ROOT, "target", "release", "bundle", "macos", `${CONFIG.productName}.app`);
}

/** The process ids of programs inside apps with `identifier`, as `ps` lists them. */
function running(identifier: string): number[] {
  const rows = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).split("\n");
  return rows.flatMap((row) => {
    const match = /^\s*(\d+)\s+(\/.+?\.app)\/Contents\/MacOS\//.exec(row);
    if (!match) return [];
    const plist = join(match[2]!, "Contents/Info.plist");
    const id = spawnSync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIdentifier", plist], { encoding: "utf8" });
    return id.stdout.trim() === identifier ? [Number(match[1])] : [];
  });
}

interface Bridge {
  js<T>(script: string): Promise<T>;
  close(): void;
}

/** The app's automation bridge: the one on localhost whose app has `identifier`. */
async function bridge(identifier: string): Promise<Bridge> {
  const open = (port: number) =>
    new Promise<WebSocket>((ok, no) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      ws.addEventListener("open", () => ok(ws), { once: true });
      ws.addEventListener("error", () => no(new Error("closed")), { once: true });
    });
  const ask = (ws: WebSocket, command: string, body: object) =>
    new Promise<{ success: boolean; data?: unknown; error?: string }>((ok, no) => {
      const id = `m${Math.random()}`;
      const timer = setTimeout(() => no(new Error(`${command}: no answer`)), 30_000);
      ws.addEventListener("message", function answered(e) {
        const answer = JSON.parse(String(e.data));
        if (answer.id !== id) return;
        ws.removeEventListener("message", answered);
        clearTimeout(timer);
        ok(answer);
      });
      ws.send(JSON.stringify({ id, command, args: body }));
    });
  for (let tries = 0; tries < 120; tries++) {
    for (let port = 9223; port < 9323; port++) {
      // oxlint-disable-next-line no-await-in-loop -- the ports are tried one at a time until the app's answers
      const ws = await open(port).catch(() => null);
      if (!ws) continue;
      // oxlint-disable-next-line no-await-in-loop -- one port at a time
      const state = await ask(ws, "invoke_tauri", { command: "plugin:mcp-bridge|get_backend_state" }).catch(() => null);
      const app = (state?.data as { app?: { identifier?: string } } | undefined)?.app;
      if (app?.identifier !== identifier) {
        ws.close();
        continue;
      }
      return {
        async js<T>(script: string): Promise<T> {
          const answer = await ask(ws, "execute_js", { script });
          if (!answer.success) throw new Error(`${answer.error}\n${script.slice(0, 300)}`);
          return answer.data as T;
        },
        close: () => ws.close(),
      };
    }
    // oxlint-disable-next-line no-await-in-loop -- waits for the app to come up
    await sleep(1000);
  }
  throw new Error(`no automation bridge of ${identifier} answered: is the app built with --automation?`);
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Runs `body` in the page and waits for what it returns, however long. Its `await`s run as a
 * generator's `yield`s: the bridge evaluates a script at once only when it has no async word in
 * it (else it waits at most 5 s, and on a hidden window's slow timers), and the page's rules
 * forbid eval, so the words are spelled so that the bridge does not see them.
 */
async function run<T>(page: Bridge, body: string, ms = 120_000): Promise<T> {
  const key = `__measure${Math.random().toString(36).slice(2)}`;
  const plain = body
    .replace(/\bawait /g, "yield ")
    .replace(/new Promise\(/g, 'new (window["Prom" + "ise"])(')
    .replace(/\bPromise\./g, 'window["Prom" + "ise"].')
    .replace(/\.then\(/g, '["then"](');
  await page.js(`window.${key} = { done: false };
    var it = (function* () { ${plain} })();
    function fin(v, bad) { window.${key} = bad ? { done: true, e: String((v && v.stack) || v) } : { done: true, v: v }; }
    function step(x, bad) {
      var r;
      try { r = bad ? it.throw(x) : it.next(x); } catch (e) { fin(e, true); return; }
      if (r.done) return fin(r.value);
      window["Prom" + "ise"].resolve(r.value)["then"](function (v) { step(v); }, function (e) { step(e, true); });
    }
    step();
    return true`);
  const end = Date.now() + ms;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- polled until the page says it is done
    const got = await page.js<{ done: boolean; v?: T; e?: string } | null>(`return window.${key}`).catch(() => null);
    if (got?.done) {
      if (got.e) throw new Error(got.e);
      return got.v as T;
    }
    if (Date.now() > end) throw new Error(`timed out: ${body.slice(0, 200)}`);
    // oxlint-disable-next-line no-await-in-loop -- polled
    await sleep(250);
  }
}

/** What the page's scripts share: the probe, the next painted frame, a spread of times. */
const PAGE = `
const probe = new Proxy({}, { get: (_, name) => {
  if (!window.__openideaPerf) throw new Error("the app has no probe: build it with this script, or vite build --mode perf");
  return window.__openideaPerf[name];
} });
// The next frame painted; a window that paints none (hidden) goes on after a second, untimed.
const frame = () => Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise((r) => setTimeout(r, 1000))]);
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const until = (test, ms = 30000) => new Promise((ok, no) => {
  const end = performance.now() + ms;
  const look = () => (test() ? ok(true) : performance.now() > end ? no(new Error("timed out: " + test)) : setTimeout(look, 16));
  look();
});
const canvas = () => [...document.querySelectorAll("canvas[data-step]")].sort((a, b) => b.width * b.height - a.width * a.height)[0];
`;

interface Spread {
  n: number;
  median: number;
  p95: number;
  how?: string;
}

function spread(values: number[], how?: string): Spread {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? Number.NaN;
  return { n: values.length, median: at(0.5), p95: at(0.95), how };
}

/** Kilobytes of resident memory of `pid` and of the page's processes that came with it. */
function memory(pid: number, page: number[]): { app: number; page: number } {
  const rss = (p: number) =>
    Number(spawnSync("ps", ["-o", "rss=", "-p", String(p)], { encoding: "utf8" }).stdout.trim()) || 0;
  return { app: rss(pid), page: page.reduce((sum, p) => sum + rss(p), 0) };
}

/** The web content and graphics processes of WebKit now. */
function webkit(): number[] {
  const rows = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).split("\n");
  return rows
    .filter((r) => /com\.apple\.WebKit\.(WebContent|GPU|Networking)/.test(r))
    .map((r) => Number(r.trim().split(/\s+/)[0]));
}

async function main() {
  const bundle = app();
  const others = running(IDENTIFIER);
  if (others.length) throw new Error(`another copy of ${IDENTIFIER} runs (pid ${others.join(", ")}): quit it first`);
  // A short path: the terminal command's socket sits in the home's Library/Caches, and a socket's path has a limit.
  const home = mkdtempSync("/tmp/cw-measure-");
  const game = join(home, "game");
  cpSync(gameFrom, game, { recursive: true });
  const before = new Set(webkit());
  const child = spawn(join(bundle, "Contents/MacOS/coldwave"), [], {
    env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const quit = () => child.pid && !child.killed && child.kill();
  process.on("exit", quit);
  const page = await bridge(IDENTIFIER);
  const pagePids = webkit().filter((p) => !before.has(p));
  const results: [string, Spread | string][] = [];
  /** One measure: said as it starts, and a failed one said in the table, not the end of the run. */
  const measured = async (what: string, go: () => Promise<number[]>, how?: string) => {
    console.log(`measuring ${what}…`);
    try {
      results.push([what, spread(await go(), how)]);
    } catch (e) {
      results.push([what, `not measured: ${String(e).replace(/\s+/g, " ").slice(0, 120)}`]);
    }
  };

  // The engine to play with, and the game, let run, opened in the window.
  await run(
    page,
    `${PAGE}
    await until(() => window.__openideaPerf);
    const invoke = window.__TAURI_INTERNALS__.invoke;
    await invoke("settings_set", { scope: "global", key: "plugins.coldwave-engine", value: JSON.stringify({ frostPath: ${JSON.stringify(engine)} }) });
    await invoke("project_trust_set", { path: ${JSON.stringify(game)}, trusted: true, folder: true });
    await window.__openideaPerf.openProject(${JSON.stringify(game)});
    await until(() => canvas(), 120000);`,
  );
  await sleep(5000);
  const opened = memory(child.pid!, pagePids);

  // Picking: a point of the picture after another, to the Inspector's values painted.
  await measured("picking", () =>
    run<number[]>(
      page,
      `${PAGE}
    // The pick's action ends once the engine said what is there and the picked thing's values
    // came back; they are painted in the next frame.
    const times = [];
    for (let i = 0; i < 12; i++) {
      const x = 0.3 + 0.4 * ((i * 7) % 12) / 11, y = 0.35 + 0.3 * ((i * 5) % 12) / 11;
      const c = canvas();
      const t0 = performance.now();
      // Frame units: pixels of the picture from its bottom-left corner, y up.
      await probe.runAction("studio.pickAt", { x: x * c.width, y: (1 - y) * c.height });
      await frame();
      times.push(performance.now() - t0);
      await settle(300);
    }
    return times;`,
    ),
  );

  // An Inspector edit: a number of the picked thing changed, to the game's next picture painted.
  await measured("edit", () =>
    run<number[]>(
      page,
      `${PAGE}
    const field = () => [...document.querySelectorAll("input[aria-label]")].find((i) => / (x|y|z)$/.test(i.getAttribute("aria-label")) && i.offsetParent);
    await until(() => field(), 10000);
    const c = canvas();
    const ctx = c.getContext("2d");
    const draw = ctx.drawImage;
    let painted = 0;
    ctx.drawImage = function (...a) { painted = performance.now(); return draw.apply(this, a); };
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    const times = [];
    for (let i = 0; i < 12; i++) {
      const input = field();
      const value = Number(input.value) + (i % 2 ? -0.5 : 0.5);
      input.focus();
      painted = 0;
      const t0 = performance.now();
      set.call(input, String(value));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await until(() => painted > t0, 10000);
      await frame();
      times.push(painted - t0);
      await settle(300);
    }
    ctx.drawImage = draw;
    return times;`,
    ),
  );

  // The asset browser: opened, to every picture in it drawn; shut, and opened again.
  await measured("assets", () =>
    run<number[]>(
      page,
      `${PAGE}
    const times = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      await probe.runAction("studio.assets.show");
      await until(() => document.querySelector('[data-testid="studio-assets"]'), 20000);
      await until(() => [...document.querySelectorAll('[data-testid="studio-assets"] img')].every((img) => img.complete), 30000);
      await frame();
      times.push(performance.now() - t0);
      await probe.runAction("studio.assets.show");
      await settle(500);
    }
    return times;`,
    ),
  );

  // Typing: a script open in Code, a line of letters, each key to the frame it is painted in.
  // Real keys need the terminal to have Accessibility; without it the page puts the letters in.
  const typedReally = { yes: false };
  await measured("typing", async () => {
    await run(
      page,
      `${PAGE}
    await probe.runAction("studio.assets.open", { path: "main.luau" });
    await until(() => document.querySelector(".cm-content"), 60000);
    // The script's own editor: the tallest of the window's (a find field is one too).
    const text = [...document.querySelectorAll(".cm-content")].sort((a, b) => b.offsetHeight - a.offsetHeight)[0];
    const view = text.cmTile?.view;
    text.focus();
    if (view) view.dispatch({ selection: { anchor: view.state.doc.length } });
    window.__typed = [];
    let down = 0;
    document.addEventListener("keydown", (e) => (down = e.timeStamp), true);
    document.addEventListener("input", () => { const at = down; requestAnimationFrame(() => requestAnimationFrame((t) => window.__typed.push(performance.now() - at))); }, true);`,
      300_000,
    );
    const keys = "-- typed by measure-editor in its copy of the game";
    // Each key goes only to the app: before every key System Events is asked which process is in
    // front, and a key never goes to another window (a hidden app, or the person's own work).
    const typed = args["no-keys"]
      ? { status: 1 }
      : spawnSync("osascript", [
          "-e",
          `tell application "System Events"
        set frontmost of (first process whose unix id is ${child.pid}) to true
        delay 0.5
        repeat with c in characters of "${keys}"
          if unix id of (first process whose frontmost is true) is not ${child.pid} then error "not in front"
          keystroke c
          delay 0.12
        end repeat
      end tell`,
        ]);
    typedReally.yes = typed.status === 0;
    if (typed.status === 0) {
      await sleep(1000);
      return page.js<number[]>("return window.__typed");
    }
    return run<number[]>(
      page,
      `${PAGE}
      const times = [];
      for (const c of ${JSON.stringify(keys)}) {
        const t0 = performance.now();
        document.execCommand("insertText", false, c);
        await frame();
        times.push(performance.now() - t0);
        await settle(100);
      }
      return times;`,
      300_000,
    );
  });
  if (!typedReally.yes) results.at(-1)![0] = "typing (inserted)";

  // Memory: with the game open, and after it played for the minutes asked.
  await run(page, `${PAGE} await probe.runAction("studio.game.playPause");`);
  await sleep(minutes * 60_000);
  const after = memory(child.pid!, pagePids);
  await run(page, `${PAGE} await probe.runAction("studio.game.playPause");`).catch(() => {});
  const mb = (kb: number) => `${(kb / 1024).toFixed(0)} MB`;
  results.push(["memory, game open", `app ${mb(opened.app)}, page ${mb(opened.page)}`]);
  results.push([`memory, ${minutes} min played`, `app ${mb(after.app)}, page ${mb(after.page)}`]);
  page.close();
  quit();

  console.log(
    `\nThe editor's speed on a window on the screen (${new Date().toISOString()}, load ${execFileSync("sysctl", ["-n", "vm.loadavg"], { encoding: "utf8" }).trim()})`,
  );
  console.log(`app ${bundle}\ngame ${gameFrom}\n`);
  console.log(`${"what".padEnd(24)} ${"times".padStart(5)} ${"median ms".padStart(10)} ${"p95 ms".padStart(8)}`);
  for (const [what, r] of results) {
    if (typeof r === "string") console.log(`${what.padEnd(24)} ${r}`);
    else
      console.log(
        `${(r.how ? `${what} (${r.how})` : what).padEnd(24)} ${String(r.n).padStart(5)} ${r.median.toFixed(1).padStart(10)} ${r.p95.toFixed(1).padStart(8)}`,
      );
  }
  console.log(`\nThe app's own home folder, its logs in Library/Logs: ${home}`);
  void dirname;
}

await main();
