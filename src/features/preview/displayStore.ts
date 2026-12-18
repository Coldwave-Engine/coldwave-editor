import { Channel } from "@tauri-apps/api/core";
import { create } from "zustand";
import {
  call,
  commands,
  nextRequestId,
  type DisplayFrame,
  type DisplayInput,
  type DisplayPermission,
  type DisplayPermissions,
  type DisplaySession,
  type DisplaySimulatorDiscovery,
  type DisplayWindow,
  type RequestId,
} from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { displayAgentControl } from "@/workbench/displayAgentControl";
import { createDisplayAgentHost, type DisplayAgentStatus } from "./displayAgentHost";
import { displayAgentPort } from "./displayAgentPort";
import { capturePreviewScope, previewScopeCurrent } from "./store";

interface DisplayState {
  agentStatus: DisplayAgentStatus;
  windows: DisplayWindow[];
  simulators: DisplaySimulatorDiscovery | null;
  simulatorStatus: "idle" | "loading" | "ready";
  permissions: DisplayPermissions | null;
  session: DisplaySession | null;
  frame: DisplayFrame | null;
  busy: boolean;
  error: string | null;
  details: string | null;
}
const initial = (): DisplayState => ({
  agentStatus: "idle",
  windows: [],
  simulators: null,
  simulatorStatus: "idle",
  permissions: null,
  session: null,
  frame: null,
  busy: false,
  error: null,
  details: null,
});
export const useDisplay = create<DisplayState>(initial);
const agentHost = createDisplayAgentHost(displayAgentPort(), (agentStatus) => useDisplay.setState({ agentStatus }));
let generation = 0;
let stream: RequestId | undefined;
let discovering: RequestId | undefined;
let opening: RequestId | undefined;
let inputQueue = Promise.resolve();
let queuedInputs = 0;
let modeGeneration = 0;
function failure(error: unknown, message: string) {
  useDisplay.setState({ error: message, details: error instanceof Error ? error.message : String(error) });
}
export async function discoverWindows() {
  const scope = capturePreviewScope();
  stopDisplay();
  const current = generation;
  useDisplay.setState({ busy: true, error: null, details: null, windows: [] });
  try {
    const permissions = await call(commands.displayPermissions());
    if (current !== generation || !previewScopeCurrent(scope)) return;
    useDisplay.setState({ permissions });
    if (permissions.supported && permissions.capture) {
      const windows = await call(commands.displayWindows());
      if (current === generation && previewScopeCurrent(scope)) useDisplay.setState({ windows });
    }
  } catch (error) {
    if (current === generation && previewScopeCurrent(scope))
      failure(error, tx("Could not discover app windows. Try again."));
  } finally {
    if (current === generation) useDisplay.setState({ busy: false });
  }
}
export async function requestDisplayPermission(permission: DisplayPermission) {
  const scope = capturePreviewScope();
  const current = generation;
  useDisplay.setState({ busy: true, error: null, details: null });
  try {
    const permissions = await call(commands.displayRequestPermission(permission));
    if (current === generation && previewScopeCurrent(scope)) useDisplay.setState({ permissions });
  } catch (error) {
    if (current === generation && previewScopeCurrent(scope))
      failure(error, tx("Could not request the system permission. Check System Settings."));
  } finally {
    if (current === generation) useDisplay.setState({ busy: false });
  }
}
function closeSession() {
  agentHost.detach();
  displayAgentControl.reset();
  const session = useDisplay.getState().session;
  const request = stream;
  stream = undefined;
  useDisplay.setState({ session: null, frame: null });
  if (request !== undefined) void commands.cancelRequest(request).catch(() => {});
  if (session) void commands.displayClose(session.id).catch(() => {});
}
export function stopDisplay() {
  if (discovering !== undefined) void commands.cancelRequest(discovering).catch(() => {});
  if (opening !== undefined) void commands.cancelRequest(opening).catch(() => {});
  discovering = opening = undefined;
  generation++;
  modeGeneration++;
  closeSession();
  useDisplay.setState({ busy: false, simulatorStatus: useDisplay.getState().simulators ? "ready" : "idle" });
}
export function resetDisplay() {
  stopDisplay();
  useDisplay.setState(initial());
}
export async function openDisplay(windowId: number | string) {
  const scope = capturePreviewScope();
  const expected = scope.project.sessionId;
  if (!expected) throw new Error(tx("Reopen the project before starting Device Preview."));
  stopDisplay();
  const current = generation;
  useDisplay.setState({ busy: true, error: null, details: null });
  const requestId = nextRequestId();
  if (typeof windowId === "string") opening = requestId;
  try {
    const session = await call(
      typeof windowId === "string"
        ? commands.displayOpenSimulator(windowId, expected, requestId)
        : commands.displayOpen(windowId, expected),
    );
    if (opening === requestId) opening = undefined;
    if (current !== generation || !previewScopeCurrent(scope)) {
      await commands.displayClose(session.id).catch(() => {});
      return;
    }
    useDisplay.setState({ session });
    const request = nextRequestId();
    stream = request;
    const stopMessage =
      typeof windowId === "string"
        ? tx("Simulator preview stopped. Discover simulators to reconnect.")
        : tx("App-window preview stopped. Discover windows to reconnect.");
    const channel = new Channel<DisplayFrame>();
    channel.onmessage = (frame) => {
      if (current === generation && previewScopeCurrent(scope) && frame.sessionId === session.id) {
        useDisplay.setState({ frame, busy: false });
        void call(commands.displayAck(session.id, frame.sequence)).catch((error: unknown) => {
          if (current === generation && previewScopeCurrent(scope)) {
            stopDisplay();
            failure(error, stopMessage);
          }
        });
      }
    };
    void call(commands.displayStream(session.id, request, channel))
      .catch((error: unknown) => {
        if (current === generation && previewScopeCurrent(scope)) failure(error, stopMessage);
      })
      .finally(() => {
        if (current === generation) {
          stream = undefined;
          agentHost.detach();
          displayAgentControl.reset();
          useDisplay.setState({ session: null, busy: false });
        }
      });
  } catch (error) {
    if (current === generation && previewScopeCurrent(scope))
      failure(
        error,
        typeof windowId === "string"
          ? tx("Could not open this simulator. Check that it is running and try again.")
          : tx("Could not open this app window. Discover windows and try again."),
      );
    if (current === generation) useDisplay.setState({ busy: false });
  } finally {
    if (opening === requestId) opening = undefined;
  }
}
export async function displayMode(interactive: boolean) {
  agentHost.detach();
  const scope = capturePreviewScope();
  const current = generation;
  const mode = ++modeGeneration;
  const session = useDisplay.getState().session;
  if (!session) return;
  // Locally stop accepting events immediately; the backend independently revokes its generation.
  if (!interactive) useDisplay.setState({ session: { ...session, interactive: false } });
  try {
    const updated = await call(commands.displayMode(session.id, interactive, mode));
    if (
      current === generation &&
      mode === modeGeneration &&
      previewScopeCurrent(scope) &&
      useDisplay.getState().session?.id === session.id
    )
      useDisplay.setState({ session: updated, error: null, details: null });
  } catch (error) {
    if (current === generation && mode === modeGeneration && previewScopeCurrent(scope))
      failure(error, tx("Could not change Device Preview input mode."));
  }
}
export async function displayInput(input: DisplayInput | "rotate") {
  const scope = capturePreviewScope();
  const current = generation;
  const { session, frame: observed } = useDisplay.getState();
  const takeover = agentHost.needsTakeover() ? takeDisplayControl() : undefined;
  // Takeover advances the intent synchronously; retain that intent across its acknowledgement.
  const mode = modeGeneration;
  displayAgentControl.takeover();
  if (takeover) await takeover;
  if (!session?.interactive || !observed || observed.sessionId !== session.id) return;
  const ownsInput = () => {
    const live = useDisplay.getState().session;
    return (
      current === generation &&
      mode === modeGeneration &&
      previewScopeCurrent(scope) &&
      live?.interactive &&
      live.id === session.id &&
      live.controlEpoch === session.controlEpoch
    );
  };
  const rejectInput = async (error: unknown, message: string) => {
    if (!ownsInput()) return;
    const stopping = displayMode(false);
    const stoppedMode = modeGeneration;
    await stopping;
    if (
      current === generation &&
      stoppedMode === modeGeneration &&
      previewScopeCurrent(scope) &&
      useDisplay.getState().session?.id === session.id
    )
      failure(error, message);
  };
  if (!ownsInput()) return;
  if (queuedInputs >= 32) {
    await rejectInput(new Error("Input queue is full"), tx("Device Preview input is busy. Wait before trying again."));
    return;
  }
  queuedInputs++;
  const operation = inputQueue
    .then(async () => {
      const { frame } = useDisplay.getState();
      if (!ownsInput() || !frame || frame.sessionId !== session.id) return;
      if (frame.geometryRevision !== observed.geometryRevision) {
        await rejectInput(
          new Error("Observed geometry is stale"),
          tx("The app window changed before input was sent. Try again."),
        );
        return;
      }
      try {
        if (input === "rotate") {
          if (session.simulator !== "android") throw new Error("Rotation is unsupported for this target");
          await call(commands.displayRotate(session.id, session.controlEpoch, observed.geometryRevision));
          if (
            current === generation &&
            mode === modeGeneration &&
            useDisplay.getState().frame?.geometryRevision === observed.geometryRevision
          )
            useDisplay.setState({ frame: null });
        } else await call(commands.displayInput(session.id, session.controlEpoch, observed.geometryRevision, input));
      } catch (error) {
        await rejectInput(error, tx("Input was not accepted. Check the selected app window before trying again."));
      }
    })
    .finally(() => {
      queuedInputs--;
    });
  inputQueue = operation.catch(() => {});
  await operation;
}

export async function discoverSimulators() {
  const scope = capturePreviewScope();
  stopDisplay();
  const current = generation;
  const request = nextRequestId();
  discovering = request;
  useDisplay.setState({ busy: true, error: null, details: null, simulators: null, simulatorStatus: "loading" });
  try {
    const result = await call(commands.displaySimulators(request));
    if (current === generation && previewScopeCurrent(scope))
      useDisplay.setState({ simulators: result, simulatorStatus: "ready" });
  } catch (error) {
    if (current === generation && previewScopeCurrent(scope)) {
      useDisplay.setState({ simulatorStatus: "idle" });
      failure(error, tx("Could not discover simulators. Check the installed tools and try again."));
    }
  } finally {
    if (discovering === request) discovering = undefined;
    if (current === generation) useDisplay.setState({ busy: false });
  }
}

export async function takeDisplayControl() {
  displayAgentControl.takeover();
  if (!agentHost.needsTakeover()) return;
  try {
    await agentHost.takeover(() => ++modeGeneration);
  } catch (error) {
    failure(error, tx("Could not stop agent input. Try taking control again."));
    throw error;
  }
}
export async function resumeDisplayAgent() {
  if (agentHost.needsTakeover()) await takeDisplayControl();
  const scope = capturePreviewScope();
  const { session, frame } = useDisplay.getState();
  if (!scope.project.sessionId || !session || !frame || session.simulator === "ios") {
    throw new Error(tx("This Device Preview target is not ready for agent control."));
  }
  const current = generation;
  const mode = ++modeGeneration;
  const valid = () =>
    current === generation &&
    mode === modeGeneration &&
    previewScopeCurrent(scope) &&
    useDisplay.getState().session?.id === session.id;
  try {
    await agentHost.resume(
      {
        sessionId: session.id,
        expectedSession: scope.project.sessionId,
        scopeEpoch: scope.generation,
        intent: mode,
      },
      valid,
      (updated) => useDisplay.setState({ session: updated, error: null, details: null }),
      () => ++modeGeneration,
    );
  } catch (error) {
    if (current === generation && previewScopeCurrent(scope))
      failure(error, tx("Could not enable agent control for this Device Preview target."));
    throw error;
  }
}
