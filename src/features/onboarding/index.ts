import { createElement, useEffect, useState, type ComponentType } from "react";
import { commands, isTauri } from "@/platform/ipc";
import { provideStartupLaunch, startupLaunchHandled } from "@/platform/project";
import { FIRST_RUN_SETUP } from "@/workbench/chromeFilter";
import { registerOverlay } from "@/workbench/contributions";
import {
  beginStartupOnboardingBarrier,
  clearOnboardingRecord,
  openSetupWizard,
  readOnboardingRecord,
  settleStartupOnboardingBarrier,
  useSetupWizard,
} from "./store";

let cachedWizard: ComponentType | null = null;
let wizardPromise: Promise<ComponentType> | null = null;

function preloadWizard(): Promise<ComponentType> {
  if (!wizardPromise) {
    wizardPromise = import("./SetupWizard").then((m) => {
      cachedWizard = m.SetupWizardOverlay;
      return cachedWizard;
    });
  }
  return wizardPromise;
}

function SetupWizardHost() {
  const open = useSetupWizard((s) => s.open);
  const [, setLoaded] = useState(() => cachedWizard !== null);

  useEffect(() => {
    if (!open || cachedWizard) return;
    let alive = true;
    void preloadWizard().then(() => {
      if (alive) setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  if (!open) return null;
  if (cachedWizard) {
    return createElement(cachedWizard);
  }
  // Immediate opaque pre-launch curtain while the SetupWizard chunk resolves so Welcome never flashes underneath.
  return createElement("div", {
    style: {
      position: "fixed",
      inset: 0,
      zIndex: "calc(var(--z-dialog, 900) - 2)",
      background: "var(--bg-island, var(--bg-dialog, #141416))",
    },
  });
}

export function activate(): () => void {
  if (!isTauri()) {
    return () => {};
  }

  const disposers = [
    registerOverlay({ id: "coldwave.setupWizard", component: SetupWizardHost }),
    () => settleStartupOnboardingBarrier(),
  ];

  // Gate `reopenLastProject()` behind the pre-launch Setup Wizard so first-run setup
  // always runs full-window BEFORE the IDE/project opens, while `holdSplash` only waits
  // on `startupLaunchHandled()` before our wrapper is installed.
  const cliLaunch = startupLaunchHandled();

  if (FIRST_RUN_SETUP && !readOnboardingRecord()) {
    // Consume any reset env flag so it cannot re-trigger later in the same session.
    void commands.onboardingConsumeReset().catch(() => false);
    void preloadWizard();
    const onboardingGate = beginStartupOnboardingBarrier();
    provideStartupLaunch(cliLaunch.then(() => onboardingGate));
    openSetupWizard("plugins", "startup");
  } else {
    // Support `COLDWAVE_RESET_SETUP=1` to clear WebKit's persisted onboarding record
    // directly from inside the running WebView and re-run the pre-launch installer once.
    const resetGate = commands
      .onboardingConsumeReset()
      .catch(() => false)
      .then((shouldReset) => {
        if (!shouldReset) return;
        clearOnboardingRecord();
        void preloadWizard();
        const onboardingGate = beginStartupOnboardingBarrier();
        openSetupWizard("plugins", "startup");
        return onboardingGate;
      });
    provideStartupLaunch(Promise.all([cliLaunch, resetGate]).then(() => {}));
  }

  return () => disposers.reverse().forEach((d) => d());
}
