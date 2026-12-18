import { ADD_AGENT, providerOptions } from "./providerOptions";
import { afterEach, expect, it } from "vitest";
import type { AgentProvider } from "@/bindings";
import { registerAgentExecutionRoute, useAgentContext } from "@/workbench/agentContext";
import { otherAgents } from "./continueWith";
import { companyProviders, pickerProviders, preferredCompanyProvider } from "./providerPolicy";
import { useAgents } from "./store";

const provider = (id: string, installed = true, kind = "registry") =>
  ({ id, name: id, installed, source: { kind } }) as AgentProvider;
afterEach(() => useAgentContext.setState({ routes: new Map() }));

it("offers every agent the host reports, in the host's order", () => {
  const reported = ["claude", "codex", "gemini", "copilot", "cursor", "opencode", "pi-acp", "qwen", "my-own-agent"];
  expect(companyProviders(reported.map((id) => provider(id))).map((p) => p.id)).toEqual(reported);
  // One that is not installed is still listed: the picker shows it as such.
  expect(companyProviders([provider("claude", false)]).map((p) => p.id)).toEqual(["claude"]);
});

it("keeps the current agent while it is installed, whichever it is, else takes the first installed one", () => {
  const providers = [provider("opencode", false), provider("gemini"), provider("codex"), provider("claude")];
  expect(preferredCompanyProvider(providers, "claude")).toBe("claude");
  expect(preferredCompanyProvider(providers, "gemini")).toBe("gemini");
  expect(preferredCompanyProvider(providers, "opencode")).toBe("gemini");
  expect(preferredCompanyProvider(providers, "gone")).toBe("gemini");
  expect(preferredCompanyProvider([provider("cursor", false)], "claude")).toBe("cursor");
  expect(preferredCompanyProvider([provider("cursor", false), provider("claude", false)], "claude")).toBe("claude");
});

it("keeps the chosen agent when no agent is listed: a game opened only to read lists none", () => {
  // The store is given an empty list for a project that is not trusted (store.ts, connect) and
  // writes what this answers into the saved draft: an answer of "" there, and the first
  // installed agent once the list is back, replaced the person's agent without a word.
  expect(preferredCompanyProvider([], "my-own-agent")).toBe("my-own-agent");
  expect(preferredCompanyProvider([], "")).toBe("");
  // Listed again, it is still the one.
  expect(preferredCompanyProvider([provider("claude"), provider("my-own-agent")], "my-own-agent")).toBe("my-own-agent");
});

it("leaves an agent that serves a plugin's route to that route, and never hides a built-in one", () => {
  const off = [
    registerAgentExecutionRoute({ id: "test.route", label: "Delegated", providerId: "coordinator" }),
    registerAgentExecutionRoute({ id: "test.claude", label: "Claude elsewhere", providerId: "claude" }),
  ];
  const reported = [provider("claude", true, "builtin"), provider("coordinator"), provider("gemini", true, "builtin")];
  expect(companyProviders(reported).map((p) => p.id)).toEqual(["claude", "gemini"]);
  expect(companyProviders(reported, true).map((p) => p.id)).toEqual(["claude", "coordinator", "gemini"]);
  off.forEach((dispose) => dispose());
  expect(companyProviders(reported).map((p) => p.id)).toEqual(["claude", "coordinator", "gemini"]);
});

it("offers the same agents for a new conversation as for carrying one on", () => {
  const reported = ["claude", "codex", "gemini", "copilot", "coldwave-crew"].map((id) => provider(id, true, "builtin"));
  useAgents.setState({ providers: companyProviders(reported, true) });
  const fresh = companyProviders(useAgents.getState().providers).map((p) => p.id);
  expect(fresh).toEqual(["claude", "codex", "gemini", "copilot"]);
  expect(otherAgents({ provider: "codex" }).map((p) => p.id)).toEqual(fresh.filter((id) => id !== "codex"));
});

it("never offers Crew's coordinators as agents to start a conversation with", () => {
  const providers = [provider("codex"), provider("coldwave-crew"), provider("coldwave-crew-local-poc")];
  expect(companyProviders(providers).map((p) => p.id)).toEqual(["codex"]);
  expect(providers).toHaveLength(3);
});

it("lists the installed agents in the picker and leaves the rest to More agents…", () => {
  const reported = [
    provider("claude"),
    provider("gemini", false),
    provider("house", true, "custom"),
    provider("qwen", false),
  ];
  expect(pickerProviders(reported).map((p) => p.id)).toEqual(["claude", "house"]);
  const rows = providerOptions(pickerProviders(reported, "claude"), ((s: string) => s) as never, () => "agent");
  expect(rows.map((row) => row.label)).toEqual(["claude", "house", "More agents…"]);
  expect(rows.at(-1)?.value).toBe(ADD_AGENT);
  // The chosen agent is not dropped when it is not installed: the picker still names it.
  expect(pickerProviders(reported, "gemini").map((p) => p.id)).toEqual(["claude", "gemini", "house"]);
  expect(pickerProviders([provider("gemini", false)]).map((p) => p.id)).toEqual([]);
});
