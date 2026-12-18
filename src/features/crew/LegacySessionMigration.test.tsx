import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentConversationTarget } from "@/workbench/agentConversations";
import { LegacyCrewSession } from "./LegacySession";
import { setCrewOrigin } from "./chatProtocol";

setCrewOrigin("https://crew.example.test");

const mocks = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn() }));
vi.mock("@/platform/actions", () => ({ executeAction: mocks.open }));
vi.mock("@/workbench/contributions", () => ({
  editorService: () => ({ closeInput: mocks.close }),
  useEditorShown: () => true,
}));
const target: AgentConversationTarget = {
  providerId: "coldwave.crew",
  kind: "member",
  id: "cm_saved",
  root: "/project",
  origin: "https://crew.example.test",
  account: "saved-account",
};
const input = { kind: "agent-session", key: "saved-crew-chat", data: { conversation: target } };
beforeEach(() => {
  mocks.open.mockReset();
  mocks.close.mockReset();
});
afterEach(cleanup);

it("keeps the saved chat when opening Crew completes without a destination acknowledgement", async () => {
  mocks.open.mockResolvedValue(undefined);
  render(<LegacyCrewSession input={input} target={target} />);
  await act(async () => {});
  expect(mocks.open).toHaveBeenCalledExactlyOnceWith("crew.open", "/crew/cm_saved");
  expect(mocks.close).not.toHaveBeenCalled();
  expect(screen.getByText("This saved Crew conversation is kept here. Continue your work in Crew.")).toBeVisible();
});

it("keeps the saved chat on failed opening and permits an explicit retry", async () => {
  mocks.open.mockRejectedValueOnce(new Error("unavailable")).mockResolvedValue(undefined);
  render(<LegacyCrewSession input={input} target={target} />);
  await act(async () => {});
  expect(mocks.close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Open Crew" }));
  await act(async () => {});
  expect(mocks.open).toHaveBeenCalledTimes(2);
  expect(mocks.open).toHaveBeenLastCalledWith("crew.open", "/crew/cm_saved");
  expect(mocks.close).not.toHaveBeenCalled();
});
