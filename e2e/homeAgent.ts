import type { AgentProvider } from "../src/bindings";

/** The landing's local agent also opens in the editor: it needs the complete provider contract. */
export const HOME_AGENT: AgentProvider = {
  id: "claude",
  name: "Local agent",
  installed: true,
  command: "",
  program: "",
  args: [],
  defaultProgram: null,
  defaultArgs: [],
  loginHint: null,
  commandOverridden: false,
  commandEditable: true,
  commandReadOnlyReason: null,
  env: {},
  config: [],
  commands: [],
  source: { kind: "custom" },
};
