import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
import { draftConfig, useAgents } from "@/features/agents/store";
import { HOME_AGENT } from "../../../e2e/homeAgent";

it("the landing's agent can open a conversation before it has offered any settings", () => {
  expect(draftConfig(HOME_AGENT, useAgents.getState().draft, {})).toEqual([]);
});
