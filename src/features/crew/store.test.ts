import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCrewSurface } from "./store";
import { crewOrigin } from "./chatProtocol";
import type { CrewStatus } from "@/bindings";

const ready: CrewStatus = { state: "ready", account: "alice" };
function fixture() {
  const backend = {
    server: vi.fn(async () => "https://crew.example.test"),
    open: vi.fn(async () => ready),
    status: vi.fn(async () => ready),
    layout: vi.fn(async () => {}),
    signIn: vi.fn(async () => {}),
    reload: vi.fn(async () => {}),
    focus: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    theme: vi.fn(async (_dark: boolean, _tokens: Record<string, string>) => {}),
    signOut: vi.fn(async () => {}),
    accountControls: vi.fn(async (_enabled: boolean) => {}),
  };
  return { backend, surface: createCrewSurface(backend) };
}
const bounds = { x: 100, y: 100, width: 800, height: 600, visible: true };
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("stays not connected without opening, signing in or polling while no server is set", async () => {
  const { backend, surface } = fixture();
  backend.server.mockResolvedValue("");
  await surface.open();
  await surface.open("/tasks/one");
  await surface.signIn();
  await surface.reload();
  await surface.refresh();
  await surface.theme(true);
  await surface.layout("editor", bounds);
  await surface.focus();
  await surface.signOut();
  await vi.advanceTimersByTimeAsync(5000);
  expect(surface.state.getState().status).toEqual({ state: "not-connected", account: null });
  expect(crewOrigin()).toBe("");
  for (const call of [backend.open, backend.status, backend.signIn, backend.layout, backend.theme, backend.reload])
    expect(call).not.toHaveBeenCalled();
  backend.server.mockResolvedValue("https://crew.example.test");
  await surface.open();
  expect(crewOrigin()).toBe("https://crew.example.test");
  expect(surface.state.getState().status.state).toBe("ready");
  await surface.close();
});

it("reads the configured server without opening the surface", async () => {
  const { backend, surface } = fixture();
  expect(await surface.server()).toBe(true);
  expect(crewOrigin()).toBe("https://crew.example.test");
  backend.server.mockRejectedValue(new Error("no project"));
  expect(await surface.server()).toBe(false);
  expect(surface.state.getState().status.state).toBe("not-connected");
  expect(backend.open).not.toHaveBeenCalled();
});

it("retries surface creation after an initial open failure", async () => {
  const { backend, surface } = fixture();
  backend.open.mockRejectedValueOnce(new Error("unavailable"));
  await surface.open();
  expect(surface.state.getState().status.state).toBe("error");
  await surface.reload();
  expect(backend.open).toHaveBeenCalledTimes(2);
  expect(surface.state.getState().status.state).toBe("ready");
  await surface.close();
});

it("does not automatically reopen sign-in after an established session ends", async () => {
  const { backend, surface } = fixture();
  await surface.open();
  await vi.advanceTimersByTimeAsync(0);
  backend.status.mockResolvedValue({ state: "session-expired", account: null });
  await vi.advanceTimersByTimeAsync(2000);
  expect(backend.signIn).not.toHaveBeenCalled();
  expect(surface.state.getState().status.state).toBe("session-expired");
  await surface.close();
});

it("reuses the live document on repeated opens but accepts an explicit destination", async () => {
  const { backend, surface } = fixture();
  await Promise.all([surface.open(), surface.open(), surface.open()]);
  expect(backend.open).toHaveBeenCalledTimes(1);
  await surface.open("/tasks/one");
  expect(backend.open).toHaveBeenLastCalledWith("/tasks/one");
  await surface.close();
});
it("updates the existing surface theme without reopening or reloading the page", async () => {
  const { backend, surface } = fixture();
  await surface.open();
  await surface.theme(true);
  await surface.theme(true);
  await surface.theme(false);
  expect(backend.theme.mock.calls).toEqual([
    [true, {}],
    [false, {}],
  ]);
  expect(backend.open).toHaveBeenCalledTimes(1);
  expect(backend.reload).not.toHaveBeenCalled();
  await surface.close();
});
it("opens sign-in once and leaves a cancelled attempt for an explicit retry", async () => {
  const { backend, surface } = fixture();
  backend.status.mockResolvedValue({ state: "signed-out", account: null });
  await surface.open();
  await vi.advanceTimersByTimeAsync(5000);
  expect(backend.signIn).toHaveBeenCalledTimes(1);
  expect(surface.state.getState().status.state).toBe("signed-out");
  await surface.signIn();
  expect(backend.signIn).toHaveBeenCalledTimes(2);
  await surface.close();
});
it("shows the access request page without starting another sign-in", async () => {
  const { backend, surface } = fixture();
  backend.status.mockResolvedValue({ state: "access-required", account: null });
  await surface.layout("one", bounds);
  await surface.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(backend.signIn).not.toHaveBeenCalled();
  expect(backend.layout).toHaveBeenLastCalledWith(bounds);
  await surface.focus();
  expect(backend.focus).toHaveBeenCalledTimes(1);
  await surface.close();
});
it("hides on modal/tab changes and reuses the same surface after moving panes", async () => {
  const { backend, surface } = fixture();
  const detach = surface.attach("one");
  await surface.layout("one", bounds);
  await surface.open();
  await surface.layout("one", { ...bounds, visible: false });
  expect(backend.layout).toHaveBeenLastCalledWith({ ...bounds, visible: false });
  await surface.layout("two", { ...bounds, x: 400, width: 500 });
  detach();
  await vi.advanceTimersByTimeAsync(0);
  expect(backend.layout).toHaveBeenLastCalledWith({ ...bounds, x: 400, width: 500 });
  expect(backend.open).toHaveBeenCalledTimes(1);
  await surface.close();
});
it("does not resurrect an opening document after its last tab closed", async () => {
  const { backend, surface } = fixture();
  let resolve!: (value: CrewStatus) => void;
  backend.open.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const opening = surface.open();
  await vi.advanceTimersByTimeAsync(0);
  const closing = surface.close();
  resolve(ready);
  await Promise.all([opening, closing]);
  expect(backend.close).toHaveBeenCalledTimes(1);
  expect(backend.status).not.toHaveBeenCalled();
  await surface.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(backend.status).toHaveBeenCalled();
  await surface.close();
});
it("ignores a status response from the previous document", async () => {
  const { backend, surface } = fixture();
  let resolve!: (value: CrewStatus) => void;
  backend.status.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  await surface.open();
  await surface.close();
  await surface.open();
  await vi.advanceTimersByTimeAsync(0);
  resolve({ state: "signed-out", account: null });
  await vi.advanceTimersByTimeAsync(0);
  expect(surface.state.getState().status).toEqual(ready);
  expect(backend.signIn).not.toHaveBeenCalled();
  await surface.close();
});

it("keeps account refresh read-only and never opens an uninitialized surface or login", async () => {
  const { backend, surface } = fixture();
  await surface.refresh();
  expect(backend.open).not.toHaveBeenCalled();
  expect(backend.status).not.toHaveBeenCalled();
  await surface.open();
  await vi.advanceTimersByTimeAsync(0);
  backend.status.mockResolvedValue({ state: "signed-out", account: null });
  await surface.refresh();
  expect(surface.state.getState().status).toEqual({ state: "signed-out", account: null });
  expect(backend.signIn).not.toHaveBeenCalled();
  expect(backend.open).toHaveBeenCalledOnce();
  await surface.close();
});
it("announces replacement controls only after registration and tolerates optional loading adaptation", async () => {
  const { backend, surface } = fixture();
  await surface.accountControls(true);
  expect(backend.accountControls).not.toHaveBeenCalled();
  backend.accountControls.mockRejectedValueOnce(new Error("Document still loading"));
  await surface.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(backend.accountControls).toHaveBeenCalledWith(true);
  expect(surface.state.getState().status.state).toBe("ready");
  expect(backend.status).toHaveBeenCalled();
  await surface.accountControls(false);
  expect(backend.accountControls).toHaveBeenLastCalledWith(false);
  await surface.close();
});
it("does not adapt an unsupported native surface", async () => {
  const { backend, surface } = fixture();
  backend.open.mockResolvedValue({ state: "unsupported", account: null });
  await surface.accountControls(true);
  await surface.open();
  expect(backend.accountControls).not.toHaveBeenCalled();
  expect(surface.state.getState().status.state).toBe("unsupported");
  await surface.close();
});
it("signs out once and ignores an older status reply without reopening login", async () => {
  const { backend, surface } = fixture();
  await surface.open();
  await vi.advanceTimersByTimeAsync(0);
  let reply!: (status: CrewStatus) => void;
  backend.status.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        reply = resolve;
      }),
  );
  const reading = surface.refresh();
  const signingOut = surface.signOut();
  await surface.signOut();
  await signingOut;
  reply(ready);
  await reading;
  expect(backend.signOut).toHaveBeenCalledOnce();
  expect(surface.state.getState()).toEqual({ status: { state: "signed-out", account: null }, accountBusy: false });
  backend.status.mockResolvedValue({ state: "signed-out", account: null });
  await vi.advanceTimersByTimeAsync(2000);
  expect(backend.signIn).not.toHaveBeenCalled();
  expect(backend.open).toHaveBeenCalledOnce();
  await surface.close();
});
it("does not publish a late signout into a replacement project surface", async () => {
  const { backend, surface } = fixture();
  await surface.open();
  await vi.advanceTimersByTimeAsync(0);
  let reject!: (error: Error) => void;
  backend.signOut.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const signingOut = surface.signOut();
  await vi.advanceTimersByTimeAsync(0);
  const closing = surface.close();
  reject(new Error("Old project closed"));
  await Promise.all([signingOut, closing]);
  backend.open.mockResolvedValue({ state: "ready", account: "new-project-user" });
  backend.status.mockResolvedValue({ state: "ready", account: "new-project-user" });
  await surface.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(surface.state.getState().status.account).toBe("new-project-user");
  expect(surface.state.getState().accountBusy).toBe(false);
  await surface.close();
});

it("continues automatic status polling when the timer overlaps a manual account refresh", async () => {
  const { backend, surface } = fixture();
  await surface.open();
  await vi.advanceTimersByTimeAsync(0);
  let reply!: (status: CrewStatus) => void;
  backend.status.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        reply = resolve;
      }),
  );
  const refreshing = surface.refresh();
  await vi.advanceTimersByTimeAsync(1000);
  expect(backend.status).toHaveBeenCalledTimes(2);
  reply(ready);
  await refreshing;
  try {
    await vi.advanceTimersByTimeAsync(1000);
    expect(backend.status).toHaveBeenCalledTimes(3);
  } finally {
    await surface.close();
  }
});

it("updates custom palette changes in the same mode without navigation", async () => {
  const { backend, surface } = fixture();
  await surface.open();
  await surface.theme(true, { bg: "black", fg: "white" });
  await surface.theme(true, { bg: "black", fg: "white" });
  await surface.theme(true, { bg: "gray", fg: "white" });
  expect(backend.theme).toHaveBeenCalledTimes(2);
  expect(backend.theme).toHaveBeenLastCalledWith(true, { bg: "gray", fg: "white" });
  expect(backend.open).toHaveBeenCalledTimes(1);
  expect(backend.reload).not.toHaveBeenCalled();
  await surface.close();
});

it("initializes the surface and starts status polling when signIn is invoked before open", async () => {
  const { backend, surface } = fixture();
  backend.open.mockResolvedValueOnce({ state: "signed-out", account: null });
  backend.status.mockResolvedValueOnce({ state: "signing-in", account: null }).mockResolvedValueOnce(ready);
  await surface.signIn();
  expect(backend.open).toHaveBeenCalledWith(null);
  expect(backend.signIn).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(2000);
  expect(surface.state.getState().status).toEqual(ready);
  await surface.close();
});

it("initializes the surface and starts status polling when signIn is invoked before open", async () => {
  const { backend, surface } = fixture();
  backend.open.mockResolvedValueOnce({ state: "signed-out", account: null });
  backend.status.mockResolvedValueOnce({ state: "signing-in", account: null }).mockResolvedValueOnce(ready);
  await surface.signIn();
  expect(backend.open).toHaveBeenCalledWith(null);
  expect(backend.signIn).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(2000);
  expect(surface.state.getState().status).toEqual(ready);
  await surface.close();
});
