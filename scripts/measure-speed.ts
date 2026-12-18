/**
 * The editor's speed, measured the same way each time, in a hidden copy of the packaged app:
 *
 *   pnpm measure:speed [--app PATH] [--engine RELEASE] [--game DIR] [--play 30] [--edits 10]
 *                      [--minutes 10] [--out FILE.json] [--shot FILE.png] [--build-only]
 *                      [--tag WORD] [--names] [--why PART,PART] [--list]
 *
 * `--shot` pictures "The editor's own speed" over a playing game in both themes, from the
 * hidden window (WKWebView's own snapshot, which paints without a window on the screen);
 * `--build-only` builds the app and measures nothing. `--tag WORD` puts the word in the built app's
 * identifier, so two builds being compared are two apps. `--names` builds the frontend without
 * shortening its names and has the count name every part by its function's name, to find where
 * parts are drawn again; such a build is for looking, never for timing (its bundle is larger),
 * and without it the count names only the places that carry a label (placeNames.ts). `--why`
 * (with `--names`) says for each part named, each time it was drawn again, what was new: which of
 * its props (by name) and which of its hooks (by their place in the function, from 0). `--list`
 * measures the docked Things list too (`list` below), for a game of many things.
 *
 * Without `--app` it builds the app it measures first: the installable app with the automation
 * bridge and the counting script in it (`release-build.ts --automation`, `measure_probe.js`), its
 * frontend the production bundle with the performance harness's probe (`vite build --mode
 * perf`), every window hidden, with no Dock icon or place in the app switcher (LSUIElement),
 * under an identifier of its own (the app's with `.measure-hidden` after it). `--engine` is the engine release to put inside (else the gate's engine). Before
 * launching it sees that no other copy with that identifier runs; it starts the app with a home
 * folder of its own (a new folder in /tmp) and a copy of the game (Keepfall from the engine's
 * repository when `--game` is not given), finds the app's bridge on the ports its own process
 * listens on, and stops the app by its own process id at the end.
 *
 * A hidden window paints no frames and runs its timers once a second, and a shared machine
 * stretches every time, so what it reports is counted wherever it can be, and each time is
 * printed with the machine's load beside it:
 *
 *   start        launch to the start screen in the page, and the template pictures: how many
 *                the engine was asked to draw, and from the first asked to the last answered
 *   play         `--play` seconds of the game playing: pictures that came and were drawn a
 *                second against the game's steps a second; a picture's age from the engine
 *                starting its step to its step drawn on the canvas, and from coming to drawn;
 *                its bytes; React's commits and the components they rendered a second; the
 *                backend's calls a second; the page's busy gaps (a worker's beat late by 50 ms)
 *   edit         `--edits` numbers changed in the Inspector, each: React's commits and the
 *                components rendered, the backend's calls, and the time to the game's next
 *                picture drawn and to the page's last commit
 *   list         with `--list`: from opening the game to its first picture and to the list's first
 *                row; the rows in the page, and the page's elements; then the largest kind opened,
 *                the list scrolled to its end in steps, and rows picked: parts drawn and calls for each
 *   memory       the app's own process, the page's (WebKit's processes that came with it) and
 *                the engine's, with the game open, after one minute of play and after `--minutes`
 *
 * The counts are the app's own (`window.__coldwaveCount`, the one count "The editor's own speed"
 * shows), in every build; the script asks it to watch the costlier ones as the panel does.
 *
 * It prints a table and writes every number to `--out` (JSON) for the release's proof.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { cpus, loadavg } from "node:os";
import { parseArgs } from "node:util";

const ROOT = resolve(import.meta.dirname, "..");
const CONFIG = JSON.parse(readFileSync(join(ROOT, "src-tauri/tauri.conf.json"), "utf8"));
const TAG = process.argv.includes("--tag") ? process.argv[process.argv.indexOf("--tag") + 1] : undefined;
if (TAG !== undefined && !/^[a-z][a-z0-9]*$/.test(TAG))
  throw new Error("--tag is one word of small letters and digits");
const IDENTIFIER = `${CONFIG.identifier}${TAG ? `.${TAG}` : ""}.measure-hidden`;
const { values: args } = parseArgs({
  options: {
    app: { type: "string" },
    engine: { type: "string" },
    game: { type: "string" },
    play: { type: "string", default: "30" },
    edits: { type: "string", default: "10" },
    minutes: { type: "string", default: "10" },
    out: { type: "string" },
    shot: { type: "string" },
    "build-only": { type: "boolean" },
    tag: { type: "string" },
    names: { type: "boolean" },
    why: { type: "string" },
    list: { type: "boolean" },
  },
});
const [playSeconds, edits, minutes] = [Number(args.play), Number(args.edits), Number(args.minutes)];
const gameFrom = resolve(args.game ?? join(ROOT, "../coldwave/docs/examples/keepfall"));
if (!args["build-only"] && !existsSync(join(gameFrom, "game.toml")))
  throw new Error(`${gameFrom} holds no game.toml: name one with --game`);

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** The machine's load over the last minute, beside each time. */
const load = () => Number(loadavg()[0]!.toFixed(1));

/** The app to measure: the one named, or one built now. */
function app(): string {
  if (args.app) return resolve(args.app);
  const file = join(ROOT, "target/measure-hidden.conf.json");
  mkdirSync(dirname(file), { recursive: true });
  // The app's own Info.plist with LSUIElement: no Dock icon and no place in the app switcher, so a
  // copy being measured is never one click from showing itself.
  const plist = join(ROOT, "target/measure-hidden.Info.plist");
  writeFileSync(
    plist,
    readFileSync(join(ROOT, "src-tauri/Info.plist"), "utf8").replace(
      "<dict>",
      "<dict>\n\t<key>LSUIElement</key>\n\t<true/>",
    ),
  );
  const own = {
    identifier: IDENTIFIER,
    build: {
      beforeBuildCommand: `node scripts/check-module-paths.ts && pnpm exec vite build --mode perf${args.names ? " --minify false" : ""}`,
    },
    app: { windows: CONFIG.app.windows.map((w: object) => ({ ...w, visible: false })) },
    bundle: { macOS: { infoPlist: plist } },
  };
  writeFileSync(file, `${JSON.stringify(own, null, 2)}\n`);
  const engine = args.engine ? ["--engine", resolve(args.engine)] : [];
  const built = spawnSync(
    process.execPath,
    [join(ROOT, "scripts/release-build.ts"), "--automation", ...engine, "--bundles", "app", "--config", file],
    { cwd: ROOT, stdio: "inherit", env: { ...process.env, CARGO_INCREMENTAL: "0" } },
  );
  if (built.status !== 0) throw new Error("the app did not build");
  return join(ROOT, "target", "release", "bundle", "macos", `${CONFIG.productName}.app`);
}

interface Row {
  pid: number;
  ppid: number;
  rss: number;
  /** CPU seconds used so far. */
  cpu: number;
  command: string;
}

function processes(): Row[] {
  // `time` is the CPU time a process has used, [days-][hours:]minutes:seconds.
  const seconds = (time: string) =>
    time
      .replace("-", ":")
      .split(":")
      .reduce((sum, part, i, all) => sum + Number(part) * [86400, 3600, 60, 1].slice(-all.length)[i]!, 0);
  return execFileSync("ps", ["-axo", "pid=,ppid=,rss=,time=,command="], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]), cpu: seconds(m[4]!), command: m[5]! }));
}

/** The process ids of programs inside apps with `identifier`. */
function running(identifier: string): number[] {
  return processes().flatMap((row) => {
    const bundle = /^(\/.+?\.app)\/Contents\/MacOS\//.exec(row.command)?.[1];
    if (!bundle) return [];
    const plist = join(bundle, "Contents/Info.plist");
    const id = spawnSync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIdentifier", plist], { encoding: "utf8" });
    return id.stdout.trim() === identifier ? [row.pid] : [];
  });
}

const WEBKIT = /com\.apple\.WebKit\.(WebContent|GPU|Networking)/;

interface Bridge {
  js<T>(script: string): Promise<T>;
  /** The page as the web view draws it (WKWebView's own snapshot): never brings the window forward. */
  shot(): Promise<string>;
  /** The window's size, in points, set without showing it (the bridge's `resize_window`). */
  size(width: number, height: number): Promise<void>;
  close(): void;
}

/** The bridge of the app with process id `pid`: on the port that process listens on, never another's. */
async function bridge(pid: number): Promise<Bridge> {
  for (let tries = 0; tries < 180; tries++) {
    const listening = spawnSync("lsof", ["-nP", "-a", "-p", String(pid), "-iTCP", "-sTCP:LISTEN"], {
      encoding: "utf8",
    }).stdout;
    const ports = [...listening.matchAll(/127\.0\.0\.1:(\d+) \(LISTEN\)/g)].map((m) => Number(m[1]));
    for (const port of ports) {
      // oxlint-disable-next-line no-await-in-loop -- the app's own ports, one at a time
      const ws = await new Promise<WebSocket | null>((ok) => {
        const socket = new WebSocket(`ws://127.0.0.1:${port}`);
        socket.addEventListener("open", () => ok(socket), { once: true });
        socket.addEventListener("error", () => ok(null), { once: true });
      });
      if (!ws) continue;
      const ask = (command: string, body: object) =>
        new Promise<{ success: boolean; data?: unknown; error?: string }>((ok, no) => {
          const id = `m${Math.random()}`;
          const timer = setTimeout(() => no(new Error(`${command}: no answer`)), 60_000);
          ws.addEventListener("message", function answered(e) {
            const answer = JSON.parse(String(e.data));
            if (answer.id !== id) return;
            ws.removeEventListener("message", answered);
            clearTimeout(timer);
            ok(answer);
          });
          ws.send(JSON.stringify({ id, command, args: body }));
        });
      return {
        async js<T>(script: string): Promise<T> {
          const answer = await ask("execute_js", { script });
          if (!answer.success) throw new Error(`${answer.error}\n${script.slice(0, 300)}`);
          return answer.data as T;
        },
        async shot(): Promise<string> {
          const answer = await ask("capture_native_screenshot", { format: "png" });
          if (!answer.success) throw new Error(`screenshot: ${answer.error}`);
          // `{ dataUrl, imageWidth, imageHeight, cssWidth, cssHeight }`
          return (answer.data as { dataUrl: string }).dataUrl;
        },
        async size(width: number, height: number) {
          const answer = await ask("resize_window", { width, height });
          if (!answer.success) throw new Error(`resize: ${answer.error}`);
        },
        close: () => ws.close(),
      };
    }
    // oxlint-disable-next-line no-await-in-loop -- waits for the app to listen
    await sleep(1000);
  }
  throw new Error(`the app (pid ${pid}) opened no bridge: is it built with --automation?`);
}

/** Waits until `test` (run in the page, no async words) is true, asking every `every` ms. */
async function until(page: Bridge, test: string, ms: number, every = 200): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // oxlint-disable-next-line no-await-in-loop -- polled
    if (await page.js<boolean>(`return !!(${test})`).catch(() => false)) return true;
    // oxlint-disable-next-line no-await-in-loop -- polled
    await sleep(every);
  }
  return false;
}

interface CallRow {
  calls: number;
  answered: number;
  first: number;
  last: number;
  sent: number;
  got: number;
}
interface Counted {
  since: number;
  now: number;
  timeOrigin: number;
  commits: number;
  rendered: number;
  lastCommit: number;
  commitsAfter?: Record<string, number>;
  tops?: Record<string, number>;
  topParts?: Record<string, number>;
  calls: Record<string, CallRow>;
  pictures: {
    step: number;
    bytes: number;
    png: number;
    width: number;
    height: number;
    same: boolean;
    sentAt: number;
    ms: number;
    came: number;
  }[];
  drawn: { step: number; at: number; area: number }[];
  beats: number[];
  usable: { landing: number | null; canvas: number | null; firstCommit: number | null };
}

const read = (page: Bridge) => page.js<Counted>("return window.__coldwaveCount.read()");
const reset = (page: Bridge) =>
  page.js("window.__coldwaveCount.reset(); if (window.__why) window.__why = {}; return true");

interface Spread {
  n: number;
  median: number;
  p95: number;
  worst: number;
}
function spread(values: number[]): Spread | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
  return { n: values.length, median: at(0.5), p95: at(0.95), worst: sorted.at(-1)! };
}

/** The page's busy gaps: beats taken more than 50 ms after the one before (a beat is 20 ms). */
function gaps(beats: number[]) {
  const late = beats.slice(1).map((at, i) => at - beats[i]!);
  const busy = late.filter((g) => g > 70);
  return { beats: beats.length, late50: busy.length, worst: Math.max(0, ...late) };
}

/** Where on the page parts were drawn again from their top, the most first: how often (`tops`), or how many parts (`topParts`). */
function topsOf(counted: Counted, of: "tops" | "topParts" = "tops") {
  return Object.entries(counted[of] ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15);
}

function playOf(counted: Counted) {
  const seconds = (counted.now - counted.since) / 1000;
  const shown = counted.drawn.filter((d) => d.area > 0);
  // The game's own canvas is the largest; the start screen's or a card's are smaller.
  const largest = Math.max(0, ...shown.map((d) => d.area));
  const drawn = shown.filter((d) => d.area === largest);
  const came = new Map(counted.pictures.map((p) => [p.step, p]));
  const ages = drawn.flatMap((d) => {
    const p = came.get(d.step);
    return p?.sentAt ? [{ age: d.at - (p.sentAt - p.ms), window: d.at - p.came }] : [];
  });
  const steps = counted.pictures.length > 1 ? counted.pictures.at(-1)!.step - counted.pictures[0]!.step : 0;
  const calls = Object.entries(counted.calls)
    .map(([command, row]) => ({ command, ...row }))
    .sort((a, b) => b.calls - a.calls);
  return {
    seconds,
    gameStepsPerSecond: steps / seconds,
    picturesCamePerSecond: counted.pictures.length / seconds,
    picturesDrawnPerSecond: drawn.length / seconds,
    samePictures: counted.pictures.filter((p) => p.same).length,
    pictureSize: counted.pictures[0] ? `${counted.pictures[0].width}x${counted.pictures[0].height}` : null,
    bytesPerPicture: spread(counted.pictures.filter((p) => !p.same).map((p) => p.bytes)),
    ageMs: spread(ages.map((a) => a.age)),
    cameToDrawnMs: spread(ages.map((a) => a.window)),
    commitsPerSecond: counted.commits / seconds,
    renderedPerSecond: counted.rendered / seconds,
    commitsAfter: counted.commitsAfter ?? null,
    drawnAgainAt: topsOf(counted),
    partsAt: topsOf(counted, "topParts"),
    callsPerSecond: calls.reduce((sum, c) => sum + c.calls, 0) / seconds,
    calls: calls.slice(0, 12),
    busy: gaps(counted.beats),
  };
}

/** When the game's canvas (the largest drawn) first had a picture, in the page's `performance.now()`. */
function firstPicture(counted: Counted): number | null {
  const largest = Math.max(0, ...counted.drawn.map((d) => d.area));
  const first = counted.drawn.find((d) => d.area === largest && d.area > 0);
  return first ? first.at - counted.timeOrigin : null;
}

/** What the docked Things list costs: opening, its largest kind opened, scrolled through, and picked in. */
async function listOf(page: Bridge) {
  await until(page, "window.__listSeen !== null", 120_000, 500);
  const opened = await read(page);
  const at = await page.js<{ asked: number; seen: number | null }>(
    "return { asked: window.__openAsked, seen: window.__listSeen }",
  );
  const since = (t: number | null) => (t === null ? null : Math.round(t - at.asked));
  const rows = () =>
    page.js<{ rows: number; elements: number }>(
      `return { rows: document.querySelectorAll('[role="listbox"] [data-thing], [role="listbox"] [data-kind], [role="listbox"] [data-group]').length,
        elements: document.getElementsByTagName("*").length }`,
    );
  const sum = (counted: Counted) => ({
    commits: counted.commits,
    rendered: counted.rendered,
    calls: Object.values(counted.calls).reduce((n, r) => n + r.calls, 0),
    partsAt: topsOf(counted, "topParts").slice(0, 6),
  });
  const openRow = {
    // The game's first picture drawn on its canvas (the largest canvas drawn), in the page's clock.
    toPictureMs: since(firstPicture(opened)),
    toListMs: since(at.seen),
    // Where the opening went: the backend's calls with the most bytes, from the first asked to the last answered.
    callsOpening: Object.entries(opened.calls)
      .map(([command, row]) => ({
        command,
        calls: row.calls,
        kb: Math.round(row.got / 1024),
        fromMs: since(row.first),
        toMs: since(row.last),
      }))
      .sort((a, b) => b.kb - a.kb)
      .slice(0, 10),
    ...(await rows()),
    ...sum(opened),
    load: load(),
  };
  // The largest kind, opened as a person opens it.
  await reset(page);
  await page.js(`const kinds = [...document.querySelectorAll('[role="listbox"] [data-kind][aria-expanded="false"]')];
    const count = (k) => Number(k.textContent.replace(/\\D+/g, " ").trim().split(" ").pop() || 0);
    kinds.sort((a, b) => count(b) - count(a))[0]?.click(); return true`);
  await sleep(3000);
  const kindOpened = { ...(await rows()), ...sum(await read(page)), load: load() };
  // Scrolled to the end in twenty steps.
  await reset(page);
  for (let i = 1; i <= 20; i++) {
    // oxlint-disable-next-line no-await-in-loop -- one step at a time
    await page.js(`const list = document.querySelector('[role="listbox"][aria-label="Things"]');
      list.scrollTop = ${i / 20} * (list.scrollHeight - list.clientHeight); list.dispatchEvent(new Event("scroll")); return true`);
    // oxlint-disable-next-line no-await-in-loop -- one step at a time
    await sleep(300);
  }
  const scrolled = { steps: 20, ...(await rows()), ...sum(await read(page)), load: load() };
  // Five rows picked, one after another, each counted alone.
  const picks = [];
  for (let i = 0; i < 5; i++) {
    // oxlint-disable-next-line no-await-in-loop -- one pick at a time
    await reset(page);
    // oxlint-disable-next-line no-await-in-loop -- one pick at a time
    await page.js(`const rows = [...document.querySelectorAll('[role="listbox"][aria-label="Things"] [data-thing]')];
      rows[Math.floor(rows.length * ${(i + 0.5) / 5})]?.click(); return true`);
    // oxlint-disable-next-line no-await-in-loop -- one pick at a time
    await sleep(2000);
    // oxlint-disable-next-line no-await-in-loop -- one pick at a time
    picks.push({ ...sum(await read(page)), load: load() });
  }
  // The column's other two lists, each opened from its tab: the layers and the assets.
  const tabs: Record<string, unknown> = {};
  for (const tab of ["layers", "assets"]) {
    // oxlint-disable-next-line no-await-in-loop -- one tab at a time
    await reset(page);
    // oxlint-disable-next-line no-await-in-loop -- one tab at a time
    await page.js(`document.querySelector('[data-scene-tab="${tab}"]')?.click(); return true`);
    // oxlint-disable-next-line no-await-in-loop -- one tab at a time
    await sleep(5000);
    // oxlint-disable-next-line no-await-in-loop -- one tab at a time
    const shown = await page.js<{ rows: number; elements: number }>(
      `return { rows: document.querySelectorAll('[data-asset], [role="listbox"][aria-label="Layers"] [data-thing]').length,
        elements: document.getElementsByTagName("*").length }`,
    );
    // oxlint-disable-next-line no-await-in-loop -- one tab at a time
    tabs[tab] = { ...shown, ...sum(await read(page)), load: load() };
  }
  await page.js(`document.querySelector('[data-scene-tab="things"]')?.click(); return true`);
  await sleep(2000);
  return { open: openRow, kindOpened, scrolled, picks, ...tabs };
}

function memory(app: number, page: number[]) {
  const rows = processes();
  const rss = (pid: number) => rows.find((r) => r.pid === pid)?.rss ?? 0;
  const engines = rows.filter((r) => r.ppid === app);
  const mb = (kb: number) => Math.round(kb / 1024);
  const cpu = (pids: number[]) =>
    Number(
      rows
        .filter((r) => pids.includes(r.pid))
        .reduce((sum, r) => sum + r.cpu, 0)
        .toFixed(1),
    );
  return {
    appCpuS: cpu([app]),
    pageCpuS: cpu(page),
    engineCpuS: cpu(engines.map((r) => r.pid)),
    appMb: mb(rss(app)),
    pageMb: mb(page.reduce((sum, p) => sum + rss(p), 0)),
    // Which of the page's processes holds it: the page's own (WebContent), its drawing (GPU), its loading (Networking).
    pageMbOf: Object.fromEntries(
      ["WebContent", "GPU", "Networking"].map((kind) => [
        kind,
        mb(
          rows
            .filter((r) => page.includes(r.pid) && r.command.includes(`WebKit.${kind}`))
            .reduce((sum, r) => sum + r.rss, 0),
        ),
      ]),
    ),
    engineMb: mb(engines.reduce((sum, r) => sum + r.rss, 0)),
    load: load(),
  };
}

async function main() {
  const bundle = app();
  // Built now, measured later, when the machine is quiet enough.
  if (args["build-only"]) return void console.log(`built ${bundle}`);
  // The app's own identifier: this script's hidden build, or another automation build named.
  const identifier = spawnSync(
    "/usr/libexec/PlistBuddy",
    ["-c", "Print :CFBundleIdentifier", join(bundle, "Contents/Info.plist")],
    {
      encoding: "utf8",
    },
  ).stdout.trim();
  if (!identifier.endsWith(".measure-hidden") && !identifier.endsWith(".measure") && !identifier.endsWith(".check"))
    throw new Error(`${identifier}: not a build made to be measured, which has an identifier of its own`);
  const others = running(identifier);
  if (others.length) throw new Error(`another copy of ${identifier} runs (pid ${others.join(", ")}): not starting`);
  const home = mkdtempSync("/tmp/cw-speed-");
  const game = join(home, "game");
  cpSync(gameFrom, game, { recursive: true });
  const before = new Set(
    processes()
      .filter((r) => WEBKIT.test(r.command))
      .map((r) => r.pid),
  );
  const launched = Date.now();
  const child = spawn(join(bundle, "Contents/MacOS/coldwave"), [], {
    // The bridge never orders a window to the front for a screenshot.
    env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home, TAURI_MCP_NO_FOREGROUND: "1" },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const pid = child.pid!;
  console.log(`measuring ${bundle}, pid ${pid}, home ${home}`);
  let stopped = false;
  const quit = () => {
    if (stopped || child.exitCode !== null) return;
    stopped = true;
    process.kill(pid);
  };
  process.on("exit", quit);
  const report: Record<string, unknown> = {
    when: new Date().toISOString(),
    app: bundle,
    game: gameFrom,
    cores: cpus().length,
  };
  try {
    const page = await bridge(pid);
    // WebKit's processes that came with this app: new since the launch, the page's and its helpers'.
    const pagePids = processes()
      .filter((r) => WEBKIT.test(r.command) && !before.has(r.pid))
      .map((r) => r.pid);
    report.pagePids = pagePids;
    // The count watches the costlier things too (parts drawn and where, each picture, the beats)
    // from now, as "The editor's own speed" does while open; a build from before the count had
    // two levels watches them always.
    await until(page, "window.__coldwaveCount", 180_000);
    await page.js("const c = window.__coldwaveCount; if (c.watch) c.watch(true); return true");
    // `--names`: each part is named by its function's name, which a build without shortening kept.
    if (args.names)
      await page.js(`const hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
        const name = (t) => { if (typeof t === "function" && !t.displayName && t.name) t.displayName = t.name; };
        const walk = (root) => { const fibers = [root]; while (fibers.length) { const f = fibers.pop(); name(f.type);
          if (f.child) fibers.push(f.child); if (f.sibling) fibers.push(f.sibling); } };
        const counted = hook.onCommitFiberRoot.bind(hook);
        hook.onCommitFiberRoot = (id, root) => { walk(root.current); counted(id, root); };
        return true`);
    // `--why`: what was new each time the parts named were drawn again (props by name, hooks by place).
    if (args.names && args.why)
      await page.js(`const hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
        const wanted = new Set(${JSON.stringify(args.why.split(","))});
        window.__why = {};
        const nameOf = (t) => t && (t.displayName || t.name || (t.type && (t.type.displayName || t.type.name)));
        // What a hook holds, in brief, to tell which it is: never its words or numbers.
        const kindOf = (v) => Array.isArray(v) ? "list" + v.length : v instanceof Map ? "map" + v.size : v instanceof Set ? "set" + v.size
          : v && typeof v === "object" ? (Array.isArray(v.deps) ? "effect" : "{" + Object.keys(v).slice(0, 3).join(" ") + "}") : typeof v;
        const tell = (f) => {
          const was = f.alternate;
          if (!was) return "new";
          const props = Object.keys(f.memoizedProps || {}).filter((k) => k !== "children" && f.memoizedProps[k] !== was.memoizedProps[k]);
          const hooks = [];
          for (let [a, b, i] = [f.memoizedState, was.memoizedState, 0]; a && b && i < 200; a = a.next, b = b.next, i++)
            if (a.memoizedState !== b.memoizedState) hooks.push(i + ":" + kindOf(a.memoizedState));
          return "props[" + props.join(",") + "] hooks[" + hooks.join(",") + "]" + (f.memoizedProps === was.memoizedProps ? "" : " new props");
        };
        const counted = hook.onCommitFiberRoot.bind(hook);
        hook.onCommitFiberRoot = (id, root) => {
          const stack = [root.current];
          while (stack.length) {
            const f = stack.pop();
            if ((f.flags & 1) && wanted.has(nameOf(f.elementType) || nameOf(f.type))) {
              const key = (nameOf(f.elementType) || nameOf(f.type)) + " " + tell(f);
              window.__why[key] = (window.__why[key] || 0) + 1;
            }
            if (f.subtreeFlags & 1) for (let c = f.child; c; c = c.sibling) stack.push(c);
          }
          counted(id, root);
        };
        return true`);

    // Start: the start screen, and the template pictures the engine is asked to draw.
    await until(page, "window.__coldwaveCount && window.__coldwaveCount.read().usable.landing !== null", 180_000);
    const started = await read(page);
    const landing = started.timeOrigin + (started.usable.landing ?? 0) - launched;
    // The template pictures: asked one at a time; done when every one asked is answered and
    // no other has been asked for 20 seconds.
    let [seen, still] = ["", Date.now()];
    for (const end = Date.now() + 300_000; Date.now() < end;) {
      // oxlint-disable-next-line no-await-in-loop -- read until the template pictures stop coming
      const row = (await read(page)).calls["engine_template_look"];
      const now = JSON.stringify(row ?? null);
      if (now !== seen) [seen, still] = [now, Date.now()];
      else if (row && row.answered === row.calls && Date.now() - still > 20_000) break;
      // oxlint-disable-next-line no-await-in-loop -- polled
      await sleep(2000);
    }
    const looks = (await read(page)).calls["engine_template_look"];
    report.start = {
      launchToStartScreenMs: Math.round(landing),
      launchToPageMs: Math.round(started.timeOrigin - launched),
      commitsToStartScreen: started.commits,
      renderedToStartScreen: started.rendered,
      templateLooksAsked: looks?.calls ?? 0,
      templateLooksKb: Math.round((looks?.got ?? 0) / 1024),
      templateLooksMs: looks ? Math.round(looks.last - looks.first) : null,
      load: load(),
    };
    console.log("start", report.start);

    // The game, opened in the window; with `--list`, the moments its picture and its list's first row came.
    if (args.list) {
      await reset(page);
      await page.js(`window.__listSeen = null;
        new MutationObserver((_, o) => {
          if (document.querySelector('[role="listbox"] [data-thing], [role="listbox"] [data-kind]')) {
            window.__listSeen = performance.now(); o.disconnect();
          }
        }).observe(document.documentElement, { subtree: true, childList: true });
        window.__openAsked = performance.now(); return true`);
    }
    await page.js(`const invoke = window.__TAURI_INTERNALS__.invoke;
      invoke("project_trust_set", { path: ${JSON.stringify(game)}, trusted: true, folder: true })["then"](() => window.__openideaPerf.openProject(${JSON.stringify(game)}));
      return true`);
    if (!(await until(page, 'document.querySelector("canvas[data-step]")', 300_000, 1000)))
      throw new Error("the game's canvas never came");
    await sleep(5000);
    report.memoryOpen = memory(pid, pagePids);
    if (args.list) report.list = await listOf(page);

    // Play. A hidden page says it is hidden, and the editor then asks the engine for no pictures
    // (DisplayEditor's setShown): the page is told it is seen. It still is not: it paints no
    // frames and runs its timers and a worker's about once a second, so a hidden run's
    // pictures drawn, ages and busy gaps are not a window's; the report says so (`hidden`).
    const hidden = await page.js<boolean>('return document.visibilityState === "hidden"');
    report.hidden = hidden
      ? "HIDDEN WINDOW: pictures drawn a second, a picture's age and the busy gaps are not a window's on the screen (it paints no frames, and its timers and workers run about once a second). Counts (commits, components, calls, bytes, memory) stand. For the real picture latency run the same script once with --app set to an on-screen measuring build (`pnpm measure:editor` builds one, identifier `.measure`), its window in front."
      : "window on the screen";
    if (hidden)
      await page.js(`Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
        Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
        document.dispatchEvent(new Event("visibilitychange"));
        // The splash leaves after two animation frames, which a hidden page never has: it is
        // taken away as it would be, or the start's 60 s, counted from now, covers the page.
        if (document.getElementById("splash")) { document.getElementById("splash").remove(); window.dispatchEvent(new Event("openidea:boot-ready")); }
        return true`);
    report.playCpuBefore = memory(pid, pagePids);
    await reset(page);
    await page.js('window.__openideaPerf.runAction("studio.game.playPause"); return true');
    await sleep(playSeconds * 1000);
    const played = await read(page);
    report.playCpu = memory(pid, pagePids);
    report.play = { ...playOf(played), load: load() };
    if (args.why) report.playWhy = await page.js("const w = window.__why; window.__why = {}; return w");
    console.log("play", report.play);

    // Memory after a minute of play, then after the minutes asked.
    await sleep(Math.max(0, 60 - playSeconds) * 1000);
    report.memoryMinute = memory(pid, pagePids);
    if (minutes > 1) {
      // A sample each minute: whether the memory levels off is in the curve, not in its two ends.
      const curve = [{ minute: 1, ...(report.memoryMinute as object) }];
      for (let minute = 2; minute <= minutes; minute++) {
        // oxlint-disable-next-line no-await-in-loop -- a sample a minute
        await sleep(60_000);
        curve.push({ minute, ...memory(pid, pagePids) });
      }
      report.memoryCurve = curve;
      report[`memory${minutes}Minutes`] = curve.at(-1);
    }
    await page.js('window.__openideaPerf.runAction("studio.game.playPause"); return true');
    await sleep(3000);

    // Inspector edits: a thing picked, a number of it changed, again and again.
    const field = `[...document.querySelectorAll("input[aria-label]")].find((i) => / (x|y|z)$/.test(i.getAttribute("aria-label")) && i.offsetParent)`;
    for (let i = 0; i < 12; i++) {
      const x = 0.3 + (0.4 * ((i * 7) % 12)) / 11;
      const y = 0.35 + (0.3 * ((i * 5) % 12)) / 11;
      // oxlint-disable-next-line no-await-in-loop -- one pick at a time
      await page.js(`const c = [...document.querySelectorAll("canvas[data-step]")].sort((a, b) => b.width * b.height - a.width * a.height)[0];
        window.__openideaPerf.runAction("studio.pickAt", { x: ${x} * c.width, y: ${1 - y} * c.height }); return true`);
      // oxlint-disable-next-line no-await-in-loop -- one pick at a time
      if (await until(page, field, 5000)) break;
    }
    const tops: [string, number][][] = [];
    const whys: Record<string, number>[] = [];
    const each: {
      commits: number;
      rendered: number;
      calls: number;
      toPictureMs: number | null;
      toLastCommitMs: number;
      load: number;
    }[] = [];
    for (let i = 0; i < edits; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one edit at a time
      await reset(page);
      // oxlint-disable-next-line no-await-in-loop -- one edit at a time
      const t0 = await page.js<number>(`const input = ${field};
        if (!input) return -1;
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        input.focus();
        set.call(input, String(Number(input.value) + ${i % 2 ? -0.5 : 0.5}));
        const t0 = performance.timeOrigin + performance.now();
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        return t0`);
      if (t0 < 0) {
        report.edit = "not measured: no number of a picked thing in the Inspector";
        break;
      }
      // oxlint-disable-next-line no-await-in-loop -- one edit at a time
      await until(page, `window.__coldwaveCount.read().drawn.some((d) => d.at > ${t0})`, 10_000, 50);
      // oxlint-disable-next-line no-await-in-loop -- what follows the picture, counted too
      await sleep(1500);
      // oxlint-disable-next-line no-await-in-loop -- one edit at a time
      const counted = await read(page);
      // oxlint-disable-next-line no-await-in-loop -- one edit at a time
      if (args.why) whys.push(await page.js<Record<string, number>>("return window.__why"));
      const picture = counted.drawn.find((d) => d.at > t0);
      tops.push(topsOf(counted, "topParts"));
      each.push({
        commits: counted.commits,
        rendered: counted.rendered,
        calls: Object.values(counted.calls).reduce((sum, r) => sum + r.calls, 0),
        toPictureMs: picture ? Math.round(picture.at - t0) : null,
        toLastCommitMs: Math.round(counted.timeOrigin + counted.lastCommit - t0),
        load: load(),
      });
    }
    if (each.length)
      report.edit = {
        edits: each.length,
        commits: spread(each.map((e) => e.commits)),
        rendered: spread(each.map((e) => e.rendered)),
        calls: spread(each.map((e) => e.calls)),
        toPictureMs: spread(each.flatMap((e) => (e.toPictureMs === null ? [] : [e.toPictureMs]))),
        toLastCommitMs: spread(each.map((e) => e.toLastCommitMs)),
        // The parts each place drew, over every edit.
        partsAt: Object.entries(
          tops.flat().reduce<Record<string, number>>((sum, [at, n]) => ({ ...sum, [at]: (sum[at] ?? 0) + n }), {}),
        )
          .sort((a, b) => b[1] - a[1])
          .slice(0, 20),
        load: load(),
      };
    if (args.why)
      report.editWhy = whys.reduce<Record<string, number>>((sum, w) => {
        for (const [k, n] of Object.entries(w)) sum[k] = (sum[k] ?? 0) + n;
        return sum;
      }, {});
    console.log("edit", report.edit);
    // "The editor's own speed" open over a few seconds of play, pictured without a window, in
    // each theme: FILE.png is FILE-dark.png and FILE-light.png.
    if (args.shot) {
      await page.js(
        'window.__openideaPerf.runAction("studio.self.show"); window.__openideaPerf.runAction("studio.game.playPause"); return true',
      );
      // The size the editor's pictures for review are taken at.
      await page.size(1442, 862);
      await sleep(12_000);
      const shots: string[] = [];
      for (let turn = 0; turn < 2; turn++) {
        // oxlint-disable-next-line no-await-in-loop -- one theme, then the other
        const theme = await page.js<string>('return document.documentElement.dataset.theme || "light"');
        const file = resolve(args.shot.replace(/\.png$/, "") + `-${theme}.png`);
        // A hidden window runs no animation frames, so a transition started by the change of theme
        // stays at its start: the composer's background and the play button kept the other
        // theme's colour (round ten: currentTime 0 three seconds on). They are taken to their end.
        // oxlint-disable-next-line no-await-in-loop -- one theme, then the other
        await page.js(
          "for (const a of document.getAnimations()) if (a instanceof CSSTransition) a.finish(); return true",
        );
        // oxlint-disable-next-line no-await-in-loop -- one theme, then the other
        const data = await page.shot();
        writeFileSync(file, Buffer.from(data.replace(/^data:image\/\w+;base64,/, ""), "base64"));
        shots.push(file);
        // oxlint-disable-next-line no-await-in-loop -- one theme, then the other
        await page.js('window.__openideaPerf.runAction("view.toggleTheme"); return true');
        // oxlint-disable-next-line no-await-in-loop -- the other theme drawn
        await sleep(3000);
      }
      await page.js('window.__openideaPerf.runAction("studio.game.playPause"); return true');
      report.shots = shots;
    }
    page.close();
  } finally {
    quit();
  }
  report.loadOwed = `load ${load()} on ${cpus().length} cores: times above a load of ${cpus().length} are owed a quiet run`;
  const out = resolve(args.out ?? join(home, "speed.json"));
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  console.log(`\n${report.hidden}`);
  console.log(`\nwritten to ${out}; the app's home folder, its logs in Library/Logs: ${home}`);
}

await main();
