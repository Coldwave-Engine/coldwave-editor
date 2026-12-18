import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:1477" },
    root: { type: "string", default: process.cwd() },
    out: { type: "string", default: "target/data-search-perf" },
    runs: { type: "string", default: "3" },
  },
});
const out = path.resolve(values.out);
mkdirSync(out, { recursive: true });
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const files = [
  "src/features/database/DataView.tsx",
  "src/features/database/Grid.tsx",
  "src/features/database/resultView.ts",
  "src/features/database/useDataSearch.ts",
  "src/features/database/dataSearch.ts",
  "src/features/database/dataSearch.worker.ts",
];
const inputs = Object.fromEntries(
  files.filter((f) => existsSync(path.join(values.root, f))).map((f) => [f, sha(path.join(values.root, f))]),
);
const browser = await chromium.launch();
const report = {
  at: new Date().toISOString(),
  url: values.url,
  sourceRoot: values.root,
  inputs,
  environment: {
    platform: os.platform(),
    arch: os.arch(),
    cpus: os.cpus()[0]?.model,
    logicalCpus: os.cpus().length,
    memory: os.totalmem(),
    node: process.version,
    browser: browser.version(),
  },
  scope:
    "Chromium dev frontend, real DataView with synthetic loaded pages; not backend/network/native engine qualification",
  fixtures: [],
  samples: [],
};
const fixtures = [
  { name: "narrow", rows: 1000, cols: 8, bytes: 64 },
  { name: "wide", rows: 1000, cols: 64, bytes: 512 },
  { name: "large-cells", rows: 250, cols: 8, bytes: 8192 },
];
async function mount(page, fixture) {
  await page.goto(values.url);
  await page.getByRole("tree", { name: "Project", exact: true }).waitFor();
  return page.evaluate(async (fixture) => {
    const reactPath = "/node_modules/.vite/deps/react.js",
      domPath = "/node_modules/.vite/deps/react-dom_client.js",
      viewPath = "/src/features/database/DataView.tsx";
    const react = await import(reactPath),
      dom = await import(domPath),
      { DataView } = await import(viewPath);
    const { createElement } = react.default ?? react,
      { createRoot } = dom.default ?? dom;
    const columns = Array.from({ length: fixture.cols }, (_, c) => ({ name: "column_" + c, type: "text" }));
    const rows = Array.from({ length: fixture.rows }, (_, r) =>
      columns.map((_, c) => {
        const prefix = String(r).padStart(5, "0") + ":" + c + ":";
        return (
          prefix + "a".repeat(fixture.bytes - prefix.length - 7) + (c === 0 && r % 10 === 0 ? "needle!" : "filler!")
        );
      }),
    );
    let bytes = 0;
    for (const row of rows) for (const cell of row) bytes += cell.length * 2;
    const host = document.createElement("div");
    host.id = "data-perf-host";
    host.style.cssText = "position:fixed;inset:80px;z-index:100;display:flex;background:var(--bg-main)";
    document.body.append(host);
    createRoot(host).render(
      createElement(DataView, {
        columns,
        rowCount: rows.length,
        value: (r, c) => rows[r][c],
        panel: null,
        onPanelChange: () => {},
        searchOpen: true,
        onSearchOpenChange: () => {},
      }),
    );
    return { cells: fixture.rows * fixture.cols, utf16Bytes: bytes, expectedMatches: Math.ceil(fixture.rows / 10) };
  }, fixture);
}
try {
  for (const fixture of fixtures) {
    for (let run = 0; run < Number(values.runs); run++) {
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      const dimensions = await mount(page, fixture);
      await page.getByRole("textbox", { name: "Search in results", exact: true }).waitFor();
      await page.evaluate(async (expected) => {
        const p = {
          inputAt: 0,
          inputFrame: 0,
          completionAt: 0,
          completionFrame: 0,
          lastFrame: 0,
          frames: [],
          longTasks: [],
        };
        window.__dataSearchMeasure = p;
        p.observer = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) p.longTasks.push({ start: e.startTime, duration: e.duration });
        });
        p.observer.observe({ type: "longtask", buffered: false });
        p.listener = () => {
          p.inputAt = performance.now();
          requestAnimationFrame(() => (p.inputFrame = performance.now()));
        };
        document.addEventListener("input", p.listener, true);
        const search = document.querySelector('[role="search"]');
        p.domObserver = new MutationObserver(() => {
          if (!p.inputAt || p.completionAt) return;
          const texts = [...search.querySelectorAll("span")].map((node) => node.textContent);
          if (!texts.includes("1/" + expected)) return;
          p.completionAt = performance.now();
          requestAnimationFrame(() => (p.completionFrame = performance.now()));
        });
        p.domObserver.observe(search, { subtree: true, childList: true, characterData: true });
        const frame = (t) => {
          if (p.lastFrame) p.frames.push({ start: p.lastFrame, end: t, duration: t - p.lastFrame });
          p.lastFrame = t;
          p.frameId = requestAnimationFrame(frame);
        };
        p.frameId = requestAnimationFrame(frame);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }, dimensions.expectedMatches);
      await page.getByRole("textbox", { name: "Search in results", exact: true }).fill("needle");
      await page.waitForFunction(() => window.__dataSearchMeasure.completionFrame > 0);
      const measurement = await page.evaluate(() => {
        const p = window.__dataSearchMeasure;
        cancelAnimationFrame(p.frameId);
        for (const entry of p.observer.takeRecords())
          p.longTasks.push({ start: entry.startTime, duration: entry.duration });
        p.observer.disconnect();
        p.domObserver.disconnect();
        document.removeEventListener("input", p.listener, true);
        const longTasks = p.longTasks
          .filter((task) => task.start < p.completionFrame && task.start + task.duration > p.inputAt)
          .map((task) => ({
            ...task,
            overlapMs: Math.min(task.start + task.duration, p.completionFrame) - Math.max(task.start, p.inputAt),
          }));
        return {
          inputToFrameMs: p.inputFrame - p.inputAt,
          searchDomCompleteMs: p.completionAt - p.inputAt,
          searchFrameCompleteMs: p.completionFrame - p.inputAt,
          maxFrameGapMs: Math.max(
            0,
            ...p.frames
              .filter((frame) => frame.end > p.inputAt && frame.start < p.completionFrame)
              .map((frame) => frame.duration),
          ),
          blockingMs: longTasks.reduce((sum, task) => sum + Math.max(0, task.overlapMs - 50), 0),
          longTasks,
        };
      });
      report.samples.push({ fixture: fixture.name, run, ...dimensions, ...measurement });
      if (!run) report.fixtures.push({ ...fixture, ...dimensions });
      console.log(JSON.stringify(report.samples.at(-1)));
      await page.close();
    }
  }
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const fixture = { name: "filter-popup", rows: 1000, cols: 1, bytes: 32768 };
  const dimensions = await mount(page, fixture);
  await page.getByRole("button", { name: "Filter column_0", exact: true }).click();
  // Popup is a popover, not necessarily a dialog in the design system.
  const group = page.getByRole("group", { name: "Values", exact: true });
  await group.waitFor();
  const stats = await group.evaluate((el) => ({
    checkboxes: el.querySelectorAll('input[type="checkbox"]').length,
    textChars: el.textContent.length,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }));
  await page.screenshot({ path: path.join(out, "filter-popup.png") });
  report.filterPopup = { ...fixture, ...dimensions, ...stats };
  await page.close();
} finally {
  report.finishedAt = new Date().toISOString();
  report.inputsUnchanged = Object.entries(inputs).every(([f, h]) => sha(path.join(values.root, f)) === h);
  writeFileSync(path.join(out, "measurement.json"), JSON.stringify(report, null, 2) + "\n");
  await browser.close();
}
