import { runInNewContext } from "node:vm";
import { afterEach, expect, it, vi } from "vitest";
import accountScript from "../../../crates/ide-web/src/crew-account.js?raw";

type Account = { setManaged(enabled: boolean): boolean; signOut(): Promise<boolean> };
let dispose: (() => void) | undefined;
const footer = () => document.querySelector<HTMLElement>("aside.sb > .sb-foot")!;
function mount() {
  document.body.innerHTML = `<aside class="sb"><a href="/settings">Personal settings</a>
    <div class="sb-foot"><button class="sb-user"><div class="who"><div class="name">alice</div></div></button></div></aside>`;
}
function start(managed = false, origin = location.origin) {
  dispose = new Function(`return ${accountScript}`)()(origin, managed);
  return (window as unknown as { __coldwaveCrewAccount?: Account }).__coldwaveCrewAccount;
}
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps Crew's account control until the replacement explicitly registers and restores it on cleanup", () => {
  mount();
  const click = vi.fn();
  footer().querySelector("button")!.addEventListener("click", click);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const account = start()!;
  expect(footer().hidden).toBe(false);
  expect(account.setManaged(true)).toBe(true);
  expect(footer().hidden).toBe(true);
  expect(document.querySelector('a[href="/settings"]')).not.toBeNull();
  expect(click).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  account.setManaged(false);
  expect(footer().hidden).toBe(false);
  account.setManaged(true);
  dispose?.();
  expect(footer().hidden).toBe(false);
});

it("leaves an unrecognized or ambiguous footer available", () => {
  mount();
  footer().querySelector(".who")!.remove();
  const account = start(true)!;
  expect(footer().hidden).toBe(false);
  mount();
  document.body.append(document.querySelector("aside")!.cloneNode(true));
  account.setManaged(true);
  expect([...document.querySelectorAll<HTMLElement>(".sb-foot")].every((node) => !node.hidden)).toBe(true);
});

it("applies the registered replacement after React mounts or replaces its sidebar", async () => {
  const account = start(true)!;
  mount();
  await vi.waitFor(() => expect(footer().hidden).toBe(true));
  mount();
  await vi.waitFor(() => expect(footer().hidden).toBe(true));
  account.setManaged(false);
  expect(footer().hidden).toBe(false);
});

it("does not run on the identity provider or expose a native bridge", () => {
  mount();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(start(true, "https://login.example.test")).toBeUndefined();
  expect(footer().hidden).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  expect(Object.keys(start()!)).toEqual(["managed", "setManaged", "signOut"]);
});

it("uses the original same-origin logout contract without returning response data or following redirects", async () => {
  const json = vi.fn(() => ({ token: "must-not-read" }));
  const fetch = vi.fn(async () => ({ ok: true, json }));
  vi.stubGlobal("fetch", fetch);
  const account = start()!;
  expect(await account.signOut()).toBe(true);
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/logout", {
    method: "POST",
    credentials: "same-origin",
    redirect: "error",
    headers: { "Content-Type": "application/json", "X-Crew": "1" },
    body: "{}",
    signal: expect.any(AbortSignal),
  });
  expect(json).not.toHaveBeenCalled();
});

it("prevents duplicate logout and rejects failures without clearing a verified account itself", async () => {
  let finish!: (value: { ok: boolean }) => void;
  const fetch = vi.fn(
    () =>
      new Promise<{ ok: boolean }>((resolve) => {
        finish = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetch);
  const account = start()!;
  const first = account.signOut();
  expect(await account.signOut()).toBe(false);
  finish({ ok: false });
  expect(await first).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("aborts logout on page teardown and ignores a late successful response", async () => {
  let finish!: (value: { ok: boolean }) => void;
  const fetch = vi.fn(
    (_path: string, _options: RequestInit) =>
      new Promise<{ ok: boolean }>((resolve) => {
        finish = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetch);
  const account = start()!;
  const result = account.signOut();
  window.dispatchEvent(new Event("pagehide"));
  expect(fetch.mock.calls[0]![1].signal?.aborted).toBe(true);
  finish({ ok: true });
  expect(await result).toBe(false);
  expect(await account.signOut()).toBe(false);
});

it("wins over the page's footer layout and restores its original display style", () => {
  mount();
  footer().style.setProperty("display", "flex", "important");
  const account = start()!;
  account.setManaged(true);
  expect(getComputedStyle(footer()).display).toBe("none");
  account.setManaged(false);
  expect(footer().style.getPropertyValue("display")).toBe("flex");
  expect(footer().style.getPropertyPriority("display")).toBe("important");
  footer().hidden = true;
  account.setManaged(true);
  account.setManaged(false);
  expect(footer().hidden).toBe(true);
});

it("does not install account controls into a child frame", () => {
  const child = { top: {} };
  runInNewContext(`(${accountScript.trim().replace(/;$/, "")})("https://crew.test", true)`, {
    window: child,
    location: { origin: "https://crew.test" },
  });
  expect(child).not.toHaveProperty("__coldwaveCrewAccount");
});

it("bounds an unreachable sign-out without returning the raw network error", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(
    (_path: string, options: RequestInit) =>
      new Promise((_resolve, reject) => {
        options.signal?.addEventListener("abort", () => reject(new Error("private request details")));
      }),
  );
  vi.stubGlobal("fetch", fetch);
  const result = start()!.signOut();
  await vi.advanceTimersByTimeAsync(8000);
  expect(await result).toBe(false);
  expect(fetch.mock.calls[0]![1].signal?.aborted).toBe(true);
});
