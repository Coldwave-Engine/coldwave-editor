/**
 * Coldwave First-Run Setup Wizard state and non-destructive apply helpers.
 * Persists completion under `localStorage["coldwave.onboarding.v2"]` per profile.
 */
import { create } from "zustand";
import { useProject } from "@/platform/project";
import { call, commands, isTauri } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import type { OnboardingEnvironmentProbe } from "@/bindings";
import {
  installFromDisk,
  refreshCatalog,
  refreshPlugins,
  setPluginEnabled,
  usePlugins,
} from "@/features/plugins/store";

export const ONBOARDING_STORAGE_KEY = "coldwave.onboarding.v2";

export type WizardStep = "plugins" | "tools";

export type ToolRequirementId = "coldwave-cli" | "git-hosting" | "agent-clis" | "ios-simulators" | "android-sdk";

export interface BundledPluginSpec {
  id: string;
  name: string;
  summary: string;
}

export interface ToolRequirementSpec {
  id: ToolRequirementId;
  title: string;
  summary: string;
  pluginId?: string;
}

export const BUNDLED_PLUGINS: readonly BundledPluginSpec[] = [
  {
    id: "coldwave.crew",
    name: "Crew",
    summary: "Agent members, issues and tasks. Needs a Crew server set in Settings.",
  },
  {
    id: "coldwave.atelier",
    name: "Atelier",
    summary: "Local drawings and scene sketches.",
  },
  {
    id: "coldwave.brief",
    name: "Brief",
    summary: "Review a ticket draft, then hand it to an agent. Needs a Brief server set in Settings.",
  },
  {
    id: "coldwave.ledger",
    name: "Ledger",
    summary: "A data workspace for PostgreSQL, Redis, Couchbase and ClickHouse.",
  },
  {
    id: "coldwave.notebook",
    name: "Notebooks",
    summary: "Create and open notebooks with your selected Python environment.",
  },
  {
    id: "coldwave.preview",
    name: "Device Preview",
    summary: "Apps, iOS Simulators and Android emulators, with device discovery and Logcat access.",
  },
  {
    id: "coldwave.browser",
    name: "Browser",
    summary: "Browse websites and local web apps in the native Browser workspace.",
  },
];

export const TOOL_REQUIREMENTS: readonly ToolRequirementSpec[] = [
  {
    id: "coldwave-cli",
    title: "'coldwave' Shell Command",
    summary: "Adds `coldwave` to ~/.local/bin so you can open workspaces, diffs, and agent sessions from zsh/bash.",
  },
  {
    id: "git-hosting",
    title: "Git & Hosting CLIs (git, gh, glab)",
    summary: "Used for repository workflows, pull or merge requests, and CI checks.",
  },
  {
    id: "agent-clis",
    title: "Local Coding Agent CLIs (Cursor, Codex, OpenCode, Gemini, Pi)",
    summary: "Local coding agent harnesses used by Coldwave Agent tabs.",
  },
  {
    id: "ios-simulators",
    title: "Xcode & iOS Simulators",
    summary: "Detected via `xcrun simctl` for the iOS Simulator in Device Preview.",
    pluginId: "coldwave.preview",
  },
  {
    id: "android-sdk",
    title: "Android SDK, adb & Emulators",
    summary: "Detects `~/Library/Android/sdk` (`$ANDROID_HOME`), `adb`, and Android Virtual Devices (AVDs).",
    pluginId: "coldwave.preview",
  },
];

export interface PersistedOnboarding {
  completedAt: number;
  dismissed?: boolean;
}

export function readOnboardingRecord(): PersistedOnboarding | null {
  try {
    const raw = globalThis.localStorage?.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedOnboarding>;
    if (typeof parsed?.completedAt === "number") {
      return { completedAt: parsed.completedAt, dismissed: Boolean(parsed.dismissed) };
    }
  } catch {
    /* ignore storage errors */
  }
  return null;
}

export function writeOnboardingRecord(record: PersistedOnboarding): void {
  try {
    globalThis.localStorage?.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(record));
  } catch {
    /* ignore storage errors */
  }
}

export function clearOnboardingRecord(): void {
  try {
    globalThis.localStorage?.removeItem(ONBOARDING_STORAGE_KEY);
  } catch {
    /* ignore storage errors */
  }
}

export function defaultPlugins(): Record<string, boolean> {
  return Object.fromEntries(BUNDLED_PLUGINS.map((spec) => [spec.id, true]));
}

export function defaultTools(): Record<ToolRequirementId, boolean> {
  return Object.fromEntries(TOOL_REQUIREMENTS.map((spec) => [spec.id, true])) as Record<ToolRequirementId, boolean>;
}

export interface ToolCheckStatus {
  probing: boolean;
  probed: boolean;
  cliInstalled: boolean;
  cliPath: string | null;
  gitReady: boolean;
  glabReady: boolean;
  ghReady: boolean;
  agentClis: string[];
  xcodeAppReady: boolean;
  iosSimulators: number;
  iosIssue: string | null;
  androidSdkReady: boolean;
  androidAdbReady: boolean;
  androidAvds: number;
  androidIssue: string | null;
}

export const DEFAULT_TOOL_CHECKS: ToolCheckStatus = {
  probing: false,
  probed: false,
  cliInstalled: false,
  cliPath: null,
  gitReady: true,
  glabReady: false,
  ghReady: false,
  agentClis: [],
  xcodeAppReady: false,
  iosSimulators: 0,
  iosIssue: null,
  androidSdkReady: false,
  androidAdbReady: false,
  androidAvds: 0,
  androidIssue: null,
};

interface SetupWizardState {
  open: boolean;
  /** `"startup"` renders as a full-window first-run wizard before the IDE opens; `"dialog"` opens as a modal when re-invoked later. */
  presentation: "startup" | "dialog";
  step: WizardStep;
  selectedPlugins: Record<string, boolean>;
  selectedTools: Record<ToolRequirementId, boolean>;
  installCliOnFinish: boolean;
  applying: boolean;
  applyMessage: string | null;
  toolChecks: ToolCheckStatus;
}

let startupResolver: (() => void) | null = null;
function resolveStartupBarrier(): void {
  if (startupResolver) {
    const done = startupResolver;
    startupResolver = null;
    done();
  }
}

export const useSetupWizard = create<SetupWizardState>(() => ({
  open: false,
  presentation: "dialog",
  step: "plugins",
  selectedPlugins: defaultPlugins(),
  selectedTools: defaultTools(),
  installCliOnFinish: true,
  applying: false,
  applyMessage: null,
  toolChecks: { ...DEFAULT_TOOL_CHECKS },
}));

export function openSetupWizard(step: WizardStep = "plugins", presentation: "startup" | "dialog" = "startup"): void {
  if (readOnboardingRecord()) return;
  const s = useProject.getState();
  const hasOpenWorkspace = Boolean(s.project || s.lightEdit || s.opening);
  const mode = hasOpenWorkspace ? "dialog" : presentation;
  useSetupWizard.setState({ open: true, presentation: mode, step, applyMessage: null });
}

export function beginStartupOnboardingBarrier(): Promise<void> {
  if (readOnboardingRecord()) return Promise.resolve();
  return new Promise<void>((resolve) => {
    startupResolver = resolve;
  });
}

export function settleStartupOnboardingBarrier(): void {
  resolveStartupBarrier();
}

export function closeSetupWizard(markDismissed = true): void {
  if (markDismissed && !readOnboardingRecord()) {
    writeOnboardingRecord({ completedAt: Date.now(), dismissed: true });
  }
  useSetupWizard.setState({ open: false, applying: false, applyMessage: null });
  resolveStartupBarrier();
}

export function toggleWizardPlugin(id: string): void {
  useSetupWizard.setState((s) => {
    const nextEnabled = !s.selectedPlugins[id];
    const nextPlugins = { ...s.selectedPlugins, [id]: nextEnabled };
    const nextTools = { ...s.selectedTools };
    if (id === "coldwave.preview" && !nextEnabled) {
      nextTools["ios-simulators"] = false;
      nextTools["android-sdk"] = false;
    }
    return { selectedPlugins: nextPlugins, selectedTools: nextTools };
  });
}

export function toggleWizardTool(id: ToolRequirementId): void {
  useSetupWizard.setState((s) => {
    const nextVal = !s.selectedTools[id];
    const nextTools = { ...s.selectedTools, [id]: nextVal };
    return {
      selectedTools: nextTools,
      installCliOnFinish: id === "coldwave-cli" ? nextVal : s.installCliOnFinish,
    };
  });
}

function applyProbeResult(probe: OnboardingEnvironmentProbe): void {
  useSetupWizard.setState({
    toolChecks: {
      probing: false,
      probed: true,
      cliInstalled: probe.cliInstalled,
      cliPath: probe.cliPath,
      gitReady: probe.gitReady,
      glabReady: probe.glabReady,
      ghReady: probe.ghReady,
      agentClis: probe.agentClis,
      xcodeAppReady: probe.xcodeAppReady,
      iosSimulators: probe.iosSimulators,
      iosIssue: probe.iosIssue,
      androidSdkReady: probe.androidSdkReady,
      androidAdbReady: probe.androidAdbReady,
      androidAvds: probe.androidAvds,
      androidIssue: probe.androidIssue,
    },
  });
}

export async function probeWizardEnvironment(): Promise<void> {
  if (!isTauri()) {
    useSetupWizard.setState((s) => ({
      toolChecks: { ...s.toolChecks, probing: false, probed: true },
    }));
    return;
  }

  useSetupWizard.setState((s) => ({
    toolChecks: { ...s.toolChecks, probing: true },
  }));

  const probePromise = Promise.race([
    call(commands.onboardingProbeEnvironment()),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
  ]).catch(() => null);

  try {
    const [, , probe] = await Promise.all([
      refreshPlugins().catch(() => {}),
      refreshCatalog().catch(() => {}),
      probePromise,
    ]);
    if (probe) {
      applyProbeResult(probe);
    } else {
      useSetupWizard.setState((s) => ({
        toolChecks: {
          ...s.toolChecks,
          probing: false,
          probed: true,
          iosIssue: s.toolChecks.iosIssue ?? "Environment check timed out — click Re-check to retry.",
          androidIssue: s.toolChecks.androidIssue ?? "Environment check timed out — click Re-check to retry.",
        },
      }));
    }
  } finally {
    useSetupWizard.setState((s) =>
      s.toolChecks.probing ? { toolChecks: { ...s.toolChecks, probing: false, probed: true } } : s,
    );
  }
}

export interface EvaluatedToolRow {
  ready: boolean;
  badgeText: string;
  tone: "ok" | "action" | "pending";
  detail: string | null;
  fixCommand: string | null;
}

export function evaluateToolRequirement(id: ToolRequirementId, checks: ToolCheckStatus): EvaluatedToolRow {
  if (checks.probing && !checks.probed) {
    return {
      ready: false,
      badgeText: "Checking…",
      tone: "pending",
      detail: null,
      fixCommand: null,
    };
  }

  switch (id) {
    case "coldwave-cli":
      return checks.cliInstalled
        ? {
            ready: true,
            badgeText: "Installed",
            tone: "ok",
            detail: checks.cliPath ? tx`Linked at ${checks.cliPath}` : null,
            fixCommand: "$ coldwave .",
          }
        : {
            ready: true,
            badgeText: "Installs on Finish",
            tone: "ok",
            detail: "Will link `~/.local/bin/coldwave` automatically when you click Finish Setup.",
            fixCommand: "$ coldwave .",
          };

    case "git-hosting": {
      if (!checks.gitReady) {
        return {
          ready: false,
          badgeText: "Missing git",
          tone: "action",
          detail: "`git` command-line binary was not found on PATH.",
          fixCommand: "xcode-select --install",
        };
      }
      const hosting = [checks.ghReady && "gh", checks.glabReady && "glab"].filter(Boolean);
      return {
        ready: true,
        badgeText: hosting.length ? `git & ${hosting.join(", ")} ready` : "git ready",
        tone: "ok",
        detail: hosting.length ? null : "Install `gh` or `glab` to inspect pull or merge requests and pipelines.",
        fixCommand: null,
      };
    }

    case "agent-clis":
      if (checks.agentClis.length > 0) {
        return {
          ready: true,
          badgeText: `Ready (${checks.agentClis.join(", ")})`,
          tone: "ok",
          detail: null,
          fixCommand: null,
        };
      }
      return {
        ready: false,
        badgeText: "Not found",
        tone: "action",
        detail: "No local coding agent CLI (`cursor`, `codex`, `opencode`, `gemini`, or `pi`) detected on PATH.",
        fixCommand: "npm install -g @openai/codex opencode-ai @google/gemini-cli @mariozechner/pi-coding-agent",
      };

    case "ios-simulators":
      if (checks.iosSimulators > 0) {
        return {
          ready: true,
          badgeText: `${checks.iosSimulators} available`,
          tone: "ok",
          detail: null,
          fixCommand: null,
        };
      }
      if (!checks.xcodeAppReady) {
        return {
          ready: false,
          badgeText: "Xcode needed",
          tone: "action",
          detail: checks.iosIssue ?? "Xcode.app is required for iOS Simulators.",
          fixCommand: "sudo xcode-select -s /Applications/Xcode.app/Contents/Developer",
        };
      }
      return {
        ready: false,
        badgeText: "0 runtimes",
        tone: "action",
        detail: checks.iosIssue ?? "Xcode is installed, but 0 iOS Simulator runtimes are downloaded.",
        fixCommand: "xcodebuild -downloadPlatform iOS",
      };

    case "android-sdk":
      if (checks.androidSdkReady && checks.androidAdbReady && checks.androidAvds > 0) {
        return {
          ready: true,
          badgeText: `Ready (${checks.androidAvds} AVD${checks.androidAvds === 1 ? "" : "s"})`,
          tone: "ok",
          detail: null,
          fixCommand: null,
        };
      }
      if (!checks.androidSdkReady || !checks.androidAdbReady) {
        return {
          ready: false,
          badgeText: "SDK / adb missing",
          tone: "action",
          detail: checks.androidIssue ?? "Android SDK & `adb` not found at `~/Library/Android/sdk`.",
          fixCommand: "brew install --cask android-commandlinetools",
        };
      }
      return {
        ready: false,
        badgeText: "0 AVDs",
        tone: "action",
        detail: checks.androidIssue ?? "Android SDK & `adb` ready, but 0 Android Virtual Devices exist.",
        fixCommand: 'sdkmanager "platform-tools" "emulator" && avdmanager list device',
      };
  }
}

/**
 * Installs the selected bundled plugins from the local catalog (asking for consent where a
 * package requests capabilities), enables/disables them to
 * match the user's selection, and optionally installs the `coldwave` CLI launcher.
 */
export async function applyWizardConfiguration(): Promise<void> {
  const { selectedPlugins, selectedTools } = useSetupWizard.getState();
  const shouldInstallCli = Boolean(selectedTools["coldwave-cli"]);
  useSetupWizard.setState({ applying: true, applyMessage: "Configuring Coldwave plugins…" });
  try {
    if (isTauri()) {
      await Promise.all([refreshPlugins(), refreshCatalog()]);
      const catalog = usePlugins.getState().catalog ?? [];

      for (const spec of BUNDLED_PLUGINS) {
        const wantEnabled = Boolean(selectedPlugins[spec.id]);
        const existing = usePlugins.getState().plugins.find((p) => p.id === spec.id);

        if (!existing && wantEnabled) {
          const bundled = catalog.find((c) => c.id === spec.id && !c.problem);
          if (bundled) {
            useSetupWizard.setState({ applyMessage: `Installing ${spec.name}…` });
            // The plugins store shows the usual consent dialog for packages that ask for capabilities.
            // oxlint-disable-next-line no-await-in-loop -- plugins are installed one at a time; each may show its consent dialog
            await installFromDisk(bundled.path, false, { quiet: true });
          }
        }
      }

      await refreshPlugins();

      for (const spec of BUNDLED_PLUGINS) {
        const wantEnabled = Boolean(selectedPlugins[spec.id]);
        const plugin = usePlugins.getState().plugins.find((p) => p.id === spec.id);
        if (!plugin) continue;

        if (plugin.enabled !== wantEnabled) {
          // oxlint-disable-next-line no-await-in-loop -- plugins are installed one at a time; each may show its consent dialog
          await setPluginEnabled(spec.id, wantEnabled);
        }
      }

      if (shouldInstallCli) {
        useSetupWizard.setState({ applyMessage: "Installing 'coldwave' CLI launcher…" });
        try {
          const res = await call(commands.appCliInstall());
          useSetupWizard.setState((s) => ({
            toolChecks: { ...s.toolChecks, cliInstalled: true, cliPath: res.path },
          }));
        } catch {
          /* non-fatal */
        }
      }

      await refreshPlugins();
    }

    writeOnboardingRecord({ completedAt: Date.now(), dismissed: false });
    useSetupWizard.setState({ open: false, applying: false, applyMessage: null });
    resolveStartupBarrier();
  } finally {
    useSetupWizard.setState({ applying: false, applyMessage: null });
  }
}
