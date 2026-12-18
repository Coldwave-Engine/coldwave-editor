import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const openExternalUrl = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/platform/openUrl", () => ({ openExternalUrl }));

import { registerAction } from "@/platform/actions";
import { useProject } from "@/platform/project";
import { registerAccountService, useAccountServices, type AccountService } from "@/workbench/accountServices";
import { StatusBar } from "@/workbench/StatusBar";
import { startAccounts } from "./AccountsControl";

let dispose: (() => void)[] = [];
const service = (overrides: Partial<AccountService> = {}): AccountService => ({
  id: "crew",
  label: "Crew",
  getSnapshot: () => ({ name: "dev.user", connected: true }),
  subscribe: () => () => {},
  statusText: () => "Connected",
  connectionLabel: () => "Crew connection",
  actions: () => [],
  openAction: () => ({ id: "crew.open", label: "Open" }),
  signOutAction: () => ({ id: "crew.signOut", label: "Sign out" }),
  webUrl: () => "https://crew.example.test",
  refresh: vi.fn(async () => {}),
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  useProject.setState({ project: { root: "/tmp/proj", name: "proj", trusted: true } as never, opening: false });
});
afterEach(() => {
  dispose.reverse().forEach((off) => off());
  dispose = [];
  cleanup();
  useAccountServices.setState({ services: new Map() });
});

it("shows nothing while no feature registers an account service", () => {
  dispose.push(startAccounts());
  render(<StatusBar />);
  expect(screen.queryByRole("button", { name: /Accounts/i })).toBeNull();
});

it("lists a registered service with its Open, Web and Sign out actions", async () => {
  const open = vi.fn(),
    signOut = vi.fn(),
    connected = service();
  dispose.push(
    registerAccountService(connected),
    registerAction({ id: "crew.open", title: "Open Crew", run: open }),
    registerAction({ id: "crew.signOut", title: "Sign out of Crew", run: signOut }),
    startAccounts(),
  );
  render(<StatusBar />);
  await waitFor(() => expect(screen.getByRole("button", { name: /Accounts/i })).toHaveTextContent("dev.user"));
  expect(connected.refresh).toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: /Accounts/i }));
  expect(screen.getByLabelText("Crew connection")).toHaveTextContent("Connected");
  fireEvent.click(screen.getByRole("button", { name: "Open Crew" }));
  await waitFor(() => expect(open).toHaveBeenCalled());

  fireEvent.click(screen.getByRole("button", { name: /Accounts/i }));
  fireEvent.click(screen.getByRole("button", { name: "Crew in browser" }));
  await waitFor(() => expect(openExternalUrl).toHaveBeenCalledWith("https://crew.example.test"));

  fireEvent.click(screen.getByRole("button", { name: /Accounts/i }));
  fireEvent.click(screen.getByRole("button", { name: "Sign out of Crew" }));
  await waitFor(() => expect(signOut).toHaveBeenCalled());
});

it("shows a service without a server as not connected, with no browser link or sign-out", () => {
  dispose.push(
    registerAccountService(
      service({
        getSnapshot: () => ({ name: null, connected: false }),
        statusText: () => "Not connected: set a server in Settings",
        openAction: () => ({ id: "plugins.settings", label: "Open Settings" }),
        signOutAction: () => null,
        webUrl: () => null,
      }),
    ),
    startAccounts(),
  );
  render(<StatusBar />);
  fireEvent.click(screen.getByRole("button", { name: /Accounts/i }));
  expect(screen.getByLabelText("Crew connection")).toHaveTextContent("Not connected: set a server in Settings");
  expect(screen.getByRole("button", { name: "Open Settings Crew" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Crew in browser" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Sign out of Crew" })).toBeNull();
  expect(openExternalUrl).not.toHaveBeenCalled();
});
