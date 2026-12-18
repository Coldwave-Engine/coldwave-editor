import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { create } from "zustand";
import type { Connections } from "@/bindings";

const io = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("@/platform/ipc", () => ({ call: io.call, commands: { connectionsList: vi.fn() } }));
vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("../library", () => ({ loadLibrary: vi.fn(), pickFile: vi.fn(), useLibrary: vi.fn() }));
vi.mock("../notes", () => ({ readFrom: vi.fn(), readSources: vi.fn(), useSources: vi.fn() }));
vi.mock("../store", () => ({ useStudio: create(() => ({ project: null })) }));
vi.mock("../trial", () => ({ beforeWriting: vi.fn() }));
import { readConnections, useMake } from "./makeStore";
import { ReplayControls } from "./ReplayControls";

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  useMake.setState(useMake.getInitialState());
});

it.each([
  new Error("connections_list is not stubbed"),
  { kind: "io", message: "transport closed /private/connections.toml" },
])("leaves an unread connections list and its transport error out of Make", async (failure) => {
  useMake.setState({ connections: [], stub: true });
  io.call.mockRejectedValueOnce(failure);
  await readConnections();
  expect(useMake.getState()).toMatchObject({ connections: null, stub: false, problem: null });
  render(<ReplayControls />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByRole("button", { name: "From here · no cost" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "This step" })).toBeTruthy();
});

it("can read the connection list again after a failed read", async () => {
  io.call.mockRejectedValueOnce(new Error("connections_list is not stubbed"));
  await readConnections();
  const connections: Connections["connections"] = [];
  io.call.mockResolvedValueOnce({ connections, stub: true });
  await readConnections();
  expect(useMake.getState()).toMatchObject({ connections, stub: true, problem: null });
});
