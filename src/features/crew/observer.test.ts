// @vitest-environment node
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import script from "../../../crates/ide-web/src/crew-surface.js?raw";

const origin = "https://crew.example.test";
const response = (status: number) => ({ status, ok: status === 200, json: async () => ({ username: "alice" }) });
async function harness(code = 200, pageOrigin = origin) {
  const fetch = vi.fn(async (_url: unknown) => response(code));
  const events = new Map<string, () => void>();
  const window = {
    fetch,
    addEventListener: (name: string, fn: () => void) => events.set(name, fn),
  } as unknown as Window;
  Object.assign(window, { top: window });
  runInNewContext(`(${script.trim().replace(/;$/, "")})(${JSON.stringify(origin)})`, {
    window,
    location: { origin: pageOrigin, href: pageOrigin + "/" },
    URL,
    AbortSignal,
    setInterval: vi.fn(),
    clearInterval: vi.fn(),
  });
  await new Promise((r) => setTimeout(r, 0));
  const state = () => (window as unknown as { __coldwaveCrewState: { state: string } }).__coldwaveCrewState?.state;
  return { window, fetch, state, events };
}
it.each([
  [200, "ready"],
  [401, "signed-out"],
  [403, "access-required"],
  [503, "error"],
])("classifies identity response %s", async (status, expected) => {
  const h = await harness(status as number);
  expect(h.state()).toBe(expected);
});
it("does not execute on another origin", async () => {
  const h = await harness(200, "https://login.example.test");
  expect(h.fetch).not.toHaveBeenCalled();
  expect(h.state()).toBeUndefined();
});
it("does not let an old identity response undo logout", async () => {
  const h = await harness();
  let resolve!: (v: ReturnType<typeof response>) => void;
  h.fetch.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  h.events.get("focus")?.();
  await h.window.fetch("/api/logout", { method: "POST" });
  resolve(response(200));
  await new Promise((r) => setTimeout(r, 0));
  expect(h.state()).toBe("signed-out");
});
it("does not treat another service's 401 as a Crew logout", async () => {
  const h = await harness();
  h.fetch.mockResolvedValueOnce(response(401));
  await h.window.fetch("https://example.test/api/me");
  expect(h.state()).toBe("ready");
});
it("re-probes identity immediately after SPA sign-in or history navigation", async () => {
  const h = await harness(401);
  expect(h.state()).toBe("signed-out");
  h.fetch.mockImplementation(async () => response(200));
  await h.window.fetch("/api/crew/dashboard");
  await new Promise((r) => setTimeout(r, 0));
  expect(h.state()).toBe("ready");

  h.fetch.mockImplementation(async () => response(401));
  await h.window.fetch("/api/me");
  expect(h.state()).toBe("signed-out");
  h.fetch.mockImplementation(async () => response(200));
  h.events.get("popstate")?.();
  await new Promise((r) => setTimeout(r, 0));
  expect(h.state()).toBe("ready");
});
