// @vitest-environment jsdom
/**
 * The start that ran out of time says what it was waiting for, from the editor's own count put
 * in the page before anything else: the calls to the backend not answered, those that failed
 * ("Load failed"), whether the page had drawn, and that a very busy machine can cause it.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import probe from "../../../src-tauri/src/measure_probe.js?raw";

const boot = readFileSync("public/boot.js", "utf8");
const w = window as unknown as { __coldwaveCount?: unknown; fetch: typeof fetch };

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="root"></div><div id="splash"></div>';
  delete document.documentElement.dataset.boot;
  delete w.__coldwaveCount;
});
afterEach(() => {
  window.dispatchEvent(new Event("openidea:boot-ready"));
  vi.useRealTimers();
  document.body.innerHTML = "";
  delete w.__coldwaveCount;
});

it("names the calls still waiting and those never answered, and that a busy machine can cause it", async () => {
  w.fetch = vi.fn((url: string) =>
    String(url).includes("engine_status")
      ? new Promise<Response>(() => {})
      : Promise.reject(new TypeError("Load failed")),
  ) as unknown as typeof fetch;
  new Function(probe)();
  new Function(boot)();
  void w.fetch("ipc://localhost/engine_status", { method: "POST", body: "{}" });
  await w.fetch("ipc://localhost/settings_get", { method: "POST", body: "{}" }).catch(() => null);
  vi.advanceTimersByTime(60_000);
  const details = document.querySelector("textarea")?.value ?? "";
  expect(details).toContain("Startup did not finish within 60 seconds.");
  expect(details).toContain("Still waiting for: engine_status");
  expect(details).toContain("Never answered: settings_get (1)");
  expect(details).toContain("The page had not drawn yet.");
  expect(details).toContain("A very busy machine can make startup this slow");
});

it("says only the time and the busy machine when the page carries no count", () => {
  new Function(boot)();
  vi.advanceTimersByTime(60_000);
  const details = document.querySelector("textarea")?.value ?? "";
  expect(details).toContain("Startup did not finish within 60 seconds.");
  expect(details).not.toContain("Still waiting for");
});
