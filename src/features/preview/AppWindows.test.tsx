import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ run: vi.fn(), stop: vi.fn(), shown: true }));
vi.mock("@/platform/i18n", () => ({ tx: (s: string) => s }));
vi.mock("@/platform/ipc", () => ({ isTauri: () => true }));
vi.mock("@/platform/actions", () => ({ executeActionOrThrow: m.run }));
vi.mock("@/workbench/contributions", () => ({
  useToolWindowShown: () => m.shown,
  editorService: () => ({ openTabs: () => [] }),
  useContributions: { getState: () => ({ editorKinds: [] }), subscribe: () => () => {} },
}));
vi.mock("@/ui", () => ({
  Icon: () => null,
  Button: ({
    variant: _v,
    size: _s,
    icon: _i,
    ...props
  }: import("react").ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string; icon?: string }) => (
    <button {...props} />
  ),
  Input: (props: import("react").InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
}));
vi.mock("./displayStore", async () => {
  const { create } = await import("zustand");
  return {
    stopDisplay: m.stop,
    useDisplay: create(() => ({
      simulators: null,
      simulatorStatus: "idle",
      agentStatus: "idle",
      permissions: null,
      windows: [],
      session: null,
      frame: null,
      busy: false,
      error: null,
      details: null,
    })),
  };
});
import { AppWindows } from "./AppWindows";
import { SimulatorTargets } from "./SimulatorTargets";
import { useDisplay } from "./displayStore";
const session = {
  id: "id",
  window: { id: 7, app: "Synthetic", title: "Counter", width: 300, height: 200 },
  interactive: false,
  controlEpoch: 0,
};
const frame = { sequence: 1, sessionId: "id", geometryRevision: 1, width: 300, height: 200, jpeg: "AA==" };
beforeEach(() => {
  vi.clearAllMocks();
  m.shown = true;
  m.run.mockResolvedValue(undefined);
  useDisplay.setState({
    simulators: null,
    simulatorStatus: "idle",
    agentStatus: "idle",
    permissions: null,
    windows: [],
    session: null,
    frame: null,
    busy: false,
    error: null,
    details: null,
  });
});
function ready(interactive = false, input = true) {
  useDisplay.setState({
    permissions: { supported: true, capture: true, input },
    session: { ...session, interactive },
    frame,
  });
}
describe("app-window controls", () => {
  it("starts without discovery or permission prompts", () => {
    render(<AppWindows />);
    expect(m.run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Choose target" }));
    fireEvent.click(screen.getByRole("button", { name: "Discover windows" }));
    expect(m.run).toHaveBeenCalledWith("preview.discoverWindows", undefined);
  });
  it("shows permission action only for missing capture and never auto grants", () => {
    useDisplay.setState({ permissions: { supported: true, capture: false, input: false } });
    render(<AppWindows />);
    expect(m.run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Choose target" }));
    fireEvent.click(screen.getByRole("button", { name: "Allow Screen Recording" }));
    expect(m.run).toHaveBeenCalledWith("preview.displayPermission", "capture");
  });
  it("defaults to View only, with no image-input dispatch", () => {
    ready();
    render(<AppWindows />);
    expect(screen.getByRole("button", { name: "Device Preview input mode" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByAltText("Live app-window preview"));
    expect(m.run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Device Preview input mode" }));
    expect(m.run).toHaveBeenCalledWith("preview.displayMode", true);
  });
  it("requires Accessibility before enabling Interactive", () => {
    ready(false, false);
    render(<AppWindows />);
    expect(screen.getByRole("button", { name: "Device Preview input mode" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Device Preview options" }));
    fireEvent.click(screen.getByRole("button", { name: "Allow Accessibility" }));
    expect(m.run).toHaveBeenCalledWith("preview.displayPermission", "input");
  });
  it("maps actual image coordinates, leaves Tab navigation local, Escape revokes", () => {
    ready(true);
    render(<AppWindows />);
    const image = screen.getByAltText("Live app-window preview");
    vi.spyOn(image, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20, width: 200, height: 100 } as DOMRect);
    fireEvent.click(image, { clientX: 110, clientY: 70 });
    expect(m.run).toHaveBeenCalledWith("preview.displayInput", { type: "click", x: 0.5, y: 0.5 });
    m.run.mockClear();
    fireEvent.keyDown(image, { key: "Tab" });
    expect(m.run).toHaveBeenCalledExactlyOnceWith("preview.takeDisplayControl", undefined);
    fireEvent.keyDown(image, { key: "Escape" });
    expect(m.run).toHaveBeenCalledWith("preview.displayMode", false);
  });
  it("sends text through explicit submit and revokes on app blur", () => {
    ready(true);
    render(<AppWindows />);
    fireEvent.click(screen.getByRole("button", { name: "Device Preview options" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Text for the selected app window" }), {
      target: { value: "hello" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send text" }));
    expect(m.run).toHaveBeenCalledWith("preview.displayInput", { type: "text", text: "hello" });
    fireEvent(window, new Event("blur"));
    expect(m.run).toHaveBeenCalledWith("preview.displayMode", false);
  });
  it("stops when its panel hides and again on disposal", () => {
    const ui = render(<AppWindows />);
    m.shown = false;
    ui.rerender(<AppWindows />);
    expect(m.stop).toHaveBeenCalled();
    m.stop.mockClear();
    ui.unmount();
    expect(m.stop).toHaveBeenCalledOnce();
  });
  it("retains details for actual permission errors", () => {
    useDisplay.setState({
      error: "Could not discover app windows. Try again.",
      details: "Capture permission was revoked",
    });
    render(<AppWindows />);
    expect(screen.getByRole("alert")).toHaveTextContent("Capture permission was revoked");
    expect(screen.getByText("Details")).toBeInTheDocument();
  });
});

it("keeps target discovery behind an explicit picker and closes it on selection", () => {
  useDisplay.setState({ permissions: { supported: true, capture: true, input: true }, windows: [session.window] });
  render(<AppWindows />);
  expect(screen.queryByRole("button", { name: "Discover windows" })).toBeNull();
  expect(m.run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Choose target" }));
  fireEvent.click(screen.getByRole("button", { name: /Synthetic.*Counter/ }));
  expect(m.run).toHaveBeenCalledWith("preview.openWindow", 7);
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("shows one target label and provides a reversible local Fit control", () => {
  ready();
  render(<AppWindows />);
  expect(screen.getAllByText("Synthetic · Counter")).toHaveLength(1);
  const fit = screen.getByRole("button", { name: "Fit" });
  expect(fit).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(fit);
  expect(fit).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByAltText("Live app-window preview")).toHaveAttribute("width", "300");
  expect(m.run).not.toHaveBeenCalled();
});
it("revokes interactive input when Escape closes either dock popup", () => {
  ready(true);
  render(<AppWindows />);
  for (const label of ["Choose target", "Device Preview options"]) {
    m.run.mockClear();
    fireEvent.click(screen.getByRole("button", { name: label }));
    fireEvent.keyDown(screen.getByRole("dialog").querySelector("button") ?? screen.getByRole("dialog"), {
      key: "Escape",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(m.run).toHaveBeenCalledWith("preview.displayMode", false);
  }
});

describe("simulator capability controls", () => {
  it("supports Android opt-in without Accessibility, using the exact action", () => {
    useDisplay.setState({
      session: { ...session, simulator: "android" },
      frame: { ...frame, jpeg: "", png: "cG5n" },
      permissions: { supported: false, capture: false, input: false },
    });
    render(<AppWindows />);
    expect(screen.getByRole("img", { name: "Live simulator preview" })).toHaveAttribute(
      "src",
      "data:image/png;base64,cG5n",
    );
    const mode = screen.getByRole("button", { name: "Device Preview input mode" });
    expect(mode).not.toBeDisabled();
    fireEvent.click(mode);
    expect(m.run).toHaveBeenCalledWith("preview.displayMode", true);
    fireEvent.click(screen.getByRole("button", { name: "Device Preview options" }));
    expect(screen.getByRole("button", { name: "Rotate simulator" })).toBeDisabled();
  });
  it("keeps a stale iOS session noninteractive and does not offer rotation", () => {
    useDisplay.setState({ session: { ...session, simulator: "ios" }, frame: { ...frame, png: "cG5n" } });
    render(<AppWindows />);
    expect(screen.getByRole("button", { name: "Device Preview input mode" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Rotate simulator" })).toBeNull();
  });
  it("routes a real rotate click only in interactive Android mode", () => {
    useDisplay.setState({ session: { ...session, simulator: "android", interactive: true }, frame });
    render(<AppWindows />);
    fireEvent.click(screen.getByRole("button", { name: "Device Preview options" }));
    fireEvent.click(screen.getByRole("button", { name: "Rotate simulator" }));
    expect(m.run).toHaveBeenCalledWith("preview.rotateSimulator", undefined);
  });
});

describe("simulator target picker", () => {
  it("requires explicit discovery without prompting for native capture permission", () => {
    render(<SimulatorTargets />);
    expect(m.run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discover simulators" }));
    expect(m.run).toHaveBeenCalledExactlyOnceWith("preview.discoverSimulators", undefined);
  });
  it("retains partial discovery and uses the exact ready target", () => {
    useDisplay.setState({
      simulators: {
        targets: [
          { id: "android:7:emulator-5554", name: "Synthetic", kind: "android", ready: true },
          { id: "ios:00000000-0000-0000-0000-000000000001", name: "Stopped", kind: "ios", ready: false },
        ],
        androidError: null,
        iosError: "No runtime",
      },
      simulatorStatus: "ready",
    });
    render(<SimulatorTargets />);
    expect(
      screen.getByText("iOS discovery is unavailable. Check Xcode and its installed simulator runtime."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /Stopped/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Synthetic/ }));
    expect(m.run).toHaveBeenCalledWith("preview.openSimulator", "android:7:emulator-5554");
  });
  it("opens a booted iOS simulator for live view-only preview", () => {
    useDisplay.setState({
      simulators: {
        targets: [{ id: "ios:00000000-0000-0000-0000-000000000001", name: "Booted iOS", kind: "ios", ready: true }],
        androidError: null,
        iosError: null,
      },
      simulatorStatus: "ready",
    });
    render(<SimulatorTargets />);
    const button = screen.getByRole("button", { name: /Booted iOS/ });
    expect(button).not.toBeDisabled();
    expect(screen.getByText("Live preview (view only)")).toBeVisible();
    expect(
      screen.getByText(
        "Booted iOS simulators stream live frames in view-only mode; interact directly in Xcode Simulator.",
      ),
    ).toBeVisible();
    fireEvent.click(button);
    expect(m.run).toHaveBeenCalledWith("preview.openSimulator", "ios:00000000-0000-0000-0000-000000000001");
  });
  it("reports an empty runtime inventory without a fake preview", () => {
    useDisplay.setState({ simulators: { targets: [], androidError: null, iosError: null }, simulatorStatus: "ready" });
    render(<SimulatorTargets />);
    expect(
      screen.getByText("No simulators found. Install a runtime and start a device, then try again."),
    ).toBeVisible();
    expect(screen.queryByRole("img")).toBeNull();
    expect(m.run).not.toHaveBeenCalled();
  });
});

it("closes discovery when the selected simulator has actually opened", () => {
  render(
    <AppWindows>
      <SimulatorTargets />
    </AppWindows>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Choose target" }));
  expect(screen.getByRole("dialog")).toBeVisible();
  act(() => useDisplay.setState({ session: { ...session, simulator: "android" } }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("shows an optional simulator-only frame without changing image input coordinates", () => {
  ready(true);
  useDisplay.setState({ session: { ...session, interactive: true, simulator: "android" } });
  render(<AppWindows />);
  const image = screen.getByAltText("Live simulator preview");
  const canvas = image.parentElement!;
  expect(canvas).toHaveAttribute("data-bezel", "true");
  vi.spyOn(image, "getBoundingClientRect").mockReturnValue({ left: 20, top: 30, width: 100, height: 200 } as DOMRect);
  fireEvent.click(image, { clientX: 70, clientY: 130 });
  expect(m.run).toHaveBeenCalledWith("preview.displayInput", { type: "click", x: 0.5, y: 0.5 });
  fireEvent.click(screen.getByRole("button", { name: "Device Preview options" }));
  const toggle = screen.getByRole("button", { name: "Device frame" });
  expect(toggle).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(toggle);
  expect(canvas).toHaveAttribute("data-bezel", "false");
  act(() => useDisplay.setState({ session }));
  expect(screen.queryByRole("button", { name: "Device frame" })).toBeNull();
  expect(canvas).toHaveAttribute("data-bezel", "false");
});
