import { expect, it, vi } from "vitest";
import { crewAccountService } from "./accountConnection";
import { createCrewSurface } from "./store";

function fixture() {
  return createCrewSurface({
    server: async () => "https://crew.example.test",
    open: async () => ({ state: "loading", account: null }),
    status: async () => ({ state: "loading", account: null }),
    layout: async () => {},
    signIn: async () => {},
    reload: async () => {},
    focus: async () => {},
    close: async () => {},
    theme: async () => {},
    signOut: async () => {},
    accountControls: async () => {},
  });
}
it("publishes only the current verified name and centralized Crew row/footer actions", () => {
  const surface = fixture();
  const account = crewAccountService(surface);
  const notify = vi.fn();
  const off = account.subscribe(notify);
  expect(account.getSnapshot()).toEqual({ name: null, connected: false });
  expect(account.openAction?.()).toEqual({ id: "crew.signIn", label: "Sign in", disabled: false });
  expect(account.signOutAction?.()).toBeNull();
  expect(account.actions()).toEqual([]);
  surface.state.setState({ status: { state: "ready", account: "  alice  " } });
  expect(account.getSnapshot()).toEqual({ name: "alice", connected: true });
  expect(account.openAction?.()).toEqual({ id: "crew.open", label: "Open" });
  expect(account.signOutAction?.()).toEqual({ id: "crew.signOut", label: "Sign out", disabled: false });
  expect(account.actions().map((action) => action.id)).toEqual([
    "crew.account.devices",
    "crew.account.clients",
    "plugins.crew.account.settings",
    "settings.appearance",
  ]);
  surface.state.setState({ accountBusy: true });
  expect(account.signOutAction?.()?.disabled).toBe(true);
  surface.state.setState({ status: { state: "session-expired", account: "stale identity" } });
  expect(account.getSnapshot()).toEqual({ name: null, connected: false });
  expect(account.statusText()).toBe("Your Crew session has ended");
  expect(notify).toHaveBeenCalledTimes(3);
  off();
});
it("reports a missing server as not connected and offers Settings instead of sign-in", () => {
  const surface = fixture();
  surface.state.setState({ status: { state: "not-connected", account: null } });
  const account = crewAccountService(surface);
  expect(account.getSnapshot()).toEqual({ name: null, connected: false });
  expect(account.statusText()).toBe("Not connected: set a server in Settings");
  expect(account.openAction?.()).toEqual({ id: "plugins.settings", label: "Open Settings" });
  expect(account.signOutAction?.()).toBeNull();
  expect(account.actions()).toEqual([]);
  expect(account.webUrl?.()).toBeNull();
});
it.each(["x".repeat(257), "name\nwith controls"])("does not expose an invalid display identity", (name) => {
  const surface = fixture();
  surface.state.setState({ status: { state: "ready", account: name } });
  expect(crewAccountService(surface).getSnapshot().name).toBeNull();
});
