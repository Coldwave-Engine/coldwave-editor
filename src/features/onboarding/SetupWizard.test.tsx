import { render, screen, fireEvent } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { SetupWizardOverlay } from "./SetupWizard";
import {
  beginStartupOnboardingBarrier,
  clearOnboardingRecord,
  closeSetupWizard,
  DEFAULT_TOOL_CHECKS,
  ONBOARDING_STORAGE_KEY,
  openSetupWizard,
  defaultPlugins,
  defaultTools,
  readOnboardingRecord,
  toggleWizardPlugin,
  useSetupWizard,
} from "./store";

describe("Coldwave Setup Wizard", () => {
  beforeEach(() => {
    localStorage.removeItem(ONBOARDING_STORAGE_KEY);
    useSetupWizard.setState({
      open: false,
      step: "plugins",
      selectedPlugins: defaultPlugins(),
      selectedTools: defaultTools(),
      installCliOnFinish: true,
      applying: false,
      applyMessage: null,
      toolChecks: { ...DEFAULT_TOOL_CHECKS },
    });
  });

  it("offers the bundled plugins and unchecks the device SDK checks with Device Preview", () => {
    expect(defaultPlugins()).toEqual({
      "coldwave.crew": true,
      "coldwave.atelier": true,
      "coldwave.brief": true,
      "coldwave.ledger": true,
      "coldwave.notebook": true,
      "coldwave.preview": true,
      "coldwave.browser": true,
    });
    expect(Object.values(defaultTools()).every(Boolean)).toBe(true);

    toggleWizardPlugin("coldwave.preview");
    const { selectedPlugins, selectedTools } = useSetupWizard.getState();
    expect(selectedPlugins["coldwave.preview"]).toBe(false);
    expect(selectedPlugins["coldwave.browser"]).toBe(true);
    expect(selectedTools["ios-simulators"]).toBe(false);
    expect(selectedTools["android-sdk"]).toBe(false);
    expect(selectedTools["coldwave-cli"]).toBe(true);
  });

  it("renders steps and records dismissal when skipped", () => {
    openSetupWizard("plugins");
    render(<SetupWizardOverlay />);

    expect(screen.getByText("Welcome to Coldwave")).toBeTruthy();
    expect(screen.getByText(/7 \/ 7 bundled plugins selected/)).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Bundled Plugins/i })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Apps, Simulators & Emulators")).toBeTruthy();
    expect(screen.getByText("Websites & Local Web Apps")).toBeTruthy();
    for (const name of ["Crew", "Atelier", "Brief", "Ledger", "Notebooks", "Device Preview", "Browser"])
      expect(screen.getByLabelText(name)).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Browser"));
    expect(screen.getByText(/6 \/ 7 bundled plugins selected/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(useSetupWizard.getState().open).toBe(false);
    expect(readOnboardingRecord()?.dismissed).toBe(true);

    // Once onboarding is recorded, it cannot be reopened inside the IDE unless reset via COLDWAVE_RESET_SETUP=1.
    openSetupWizard("plugins");
    expect(useSetupWizard.getState().open).toBe(false);

    clearOnboardingRecord();
    expect(readOnboardingRecord()).toBeNull();
    openSetupWizard("plugins");
    expect(useSetupWizard.getState().open).toBe(true);
    closeSetupWizard(false);
  });

  it("never gets stuck on Checking… in CLI & SDKs and lets users uncheck iOS/Android toolchains they do not need", () => {
    openSetupWizard("tools");
    useSetupWizard.setState({
      toolChecks: {
        ...DEFAULT_TOOL_CHECKS,
        probed: true,
        gitReady: true,
        glabReady: true,
        agentClis: ["cursor", "codex", "opencode"],
        xcodeAppReady: false,
        iosSimulators: 0,
        iosIssue: "Xcode.app is not installed (only Command Line Tools detected).",
        androidSdkReady: false,
        androidAdbReady: false,
        androidAvds: 0,
        androidIssue: "Android SDK & `adb` not found (`~/Library/Android/sdk` or `$ANDROID_HOME`).",
      },
    });

    render(<SetupWizardOverlay />);

    expect(screen.queryByText("Checking…")).toBeNull();
    expect(screen.getByText("Xcode needed")).toBeTruthy();
    expect(screen.getByText("SDK / adb missing")).toBeTruthy();
    expect(screen.getByText(/3 \/ 5 selected toolchains ready/)).toBeTruthy();

    // Unchecking iOS & Android skips them cleanly and marks all remaining selected toolchains ready.
    fireEvent.click(screen.getByLabelText("Xcode & iOS Simulators"));
    fireEvent.click(screen.getByLabelText("Android SDK, adb & Emulators"));

    expect(screen.getAllByText("Skipped").length).toBe(2);
    expect(screen.getByText(/3 \/ 3 selected toolchains ready/)).toBeTruthy();
  });

  it("renders as a full-window pre-launch surface when no project is open and releases the startup barrier on completion", async () => {
    let settled = false;
    const barrier = beginStartupOnboardingBarrier().then(() => {
      settled = true;
    });
    openSetupWizard("plugins");
    expect(useSetupWizard.getState().presentation).toBe("startup");
    render(<SetupWizardOverlay />);

    expect(screen.getByRole("region", { name: "Setup Coldwave" })).toBeTruthy();
    expect(settled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    await barrier;
    expect(settled).toBe(true);
  });
});
