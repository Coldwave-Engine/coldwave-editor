/**
 * Settings › Agents › Agent Setup opened with no project (from the start screen): the host has no
 * agents to list and refuses; the page says so calmly and what to do, not the refusal in red.
 * With a project open, a refusal is still shown as it is.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { IpcError } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useSettingsFormFor } from "@/features/settings/components/context";
import { SettingsFormContext } from "@/workbench/contributions";
import { AgentRegistryPage as RegistryPage } from "./AgentRegistryPage";
import { REGISTRY_PAGE } from "./model";
import type { CommandsBackend, RegistryBackend } from "./registry";

function Page(props: ComponentProps<typeof RegistryPage>) {
  const form = useSettingsFormFor(REGISTRY_PAGE, "global");
  return (
    <SettingsFormContext.Provider value={form}>
      <RegistryPage {...props} />
    </SettingsFormContext.Provider>
  );
}

const refusing = {
  providers: () => Promise.reject(new IpcError({ kind: "notFound", message: "no project is open in this window" })),
} as unknown as CommandsBackend;
const registry = {
  list: () => Promise.resolve({ agents: [], warning: null }),
  cancel: () => {},
} as unknown as RegistryBackend;

describe("Agent Setup with no project open", () => {
  afterEach(() => useProject.setState({ project: null }));

  it("says what to do instead of the host's refusal", async () => {
    useProject.setState({ project: null });
    render(<Page backend={registry} commandBackend={refusing} />);
    expect(await screen.findByText("No project is open")).toBeTruthy();
    expect(
      screen.getByText("Agents are set up for a project. Open a game or a folder, then come back here."),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("still shows a refusal as it is when a project is open", async () => {
    useProject.setState({ project: { root: "/p", name: "p" } as never });
    render(<Page backend={registry} commandBackend={refusing} />);
    expect((await screen.findByRole("alert")).textContent).toBe("no project is open in this window");
  });
});
