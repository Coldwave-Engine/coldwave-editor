import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/platform/project", async () => {
  const { create } = await import("zustand");
  return { useProject: create(() => ({ project: { sessionId: "p1" }, opening: false })) };
});
vi.mock("@/platform/remote", async () => {
  const { create } = await import("zustand");
  return { useRemote: create(() => ({ session: null as object | null })) };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return { usePreview: create(() => ({ scopeGeneration: 1 })) };
});
vi.mock("./displayStore", async () => {
  const { create } = await import("zustand");
  return {
    useDisplay: create(() => ({
      session: { id: "s1", window: { id: 7 }, interactive: true, controlEpoch: 1 },
      frame: { sessionId: "s1", sequence: 1, geometryRevision: 1, width: 400, height: 300 },
    })),
  };
});
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { useDisplay } from "./displayStore";
import { usePreview } from "./store";
import { displayAgentControl } from "@/workbench/displayAgentControl";
import { startDisplayAgentLifecycle } from "./displayAgentLifecycle";
beforeEach(() => {
  displayAgentControl.reset();
});
it("binds exact project/surface geometry and clears on project transition and disposal", () => {
  const stop = startDisplayAgentLifecycle();
  expect(displayAgentControl.getSnapshot().binding).toMatchObject({
    projectSessionId: "p1",
    sessionId: "s1",
    targetId: "7",
    providerId: "app-window",
    scopeEpoch: 1,
    frameSequence: 1,
  });
  useProject.setState({ opening: true });
  expect(displayAgentControl.getSnapshot().binding).toBeNull();
  useProject.setState({ opening: false });
  expect(displayAgentControl.getSnapshot().binding?.sessionId).toBe("s1");
  stop();
  expect(displayAgentControl.getSnapshot().binding).toBeNull();
});
it("never binds remote, mismatched frames, or view-only mode", () => {
  const stop = startDisplayAgentLifecycle();
  useRemote.setState({ session: {} as never });
  expect(displayAgentControl.getSnapshot().binding).toBeNull();
  useRemote.setState({ session: null });
  const state = useDisplay.getState();
  useDisplay.setState({ frame: { ...state.frame!, sessionId: "wrong" } });
  expect(displayAgentControl.getSnapshot().binding).toBeNull();
  useDisplay.setState({ frame: state.frame, session: { ...state.session!, interactive: false } });
  expect(displayAgentControl.getSnapshot().binding).toBeNull();
  useDisplay.setState({ session: state.session });
  usePreview.setState({ scopeGeneration: 2 });
  expect(displayAgentControl.getSnapshot().binding?.scopeEpoch).toBe(2);
  stop();
});
