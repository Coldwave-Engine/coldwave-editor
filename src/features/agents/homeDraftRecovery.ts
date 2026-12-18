import type { Draft } from "./store";

const PREFIX = "openidea.agents.previous-draft.v1:";
const MAX_BYTES = 128 * 1024;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const string = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const choices = (value: unknown): value is Record<string, string> =>
  record(value) &&
  Object.keys(value).length <= 64 &&
  Object.entries(value).every(([key, value]) => key.length <= 256 && string(value, 4096));

const mcpOverrides = (value: unknown): value is NonNullable<Draft["mcpOverrides"]> =>
  record(value) &&
  Object.keys(value).length <= 256 &&
  Object.entries(value).every(
    ([key, enabled]) => key.trim().length > 0 && key.length <= 256 && typeof enabled === "boolean",
  );

export function readPreviousDraftSettings(scope: string): Draft | null {
  try {
    const raw = localStorage.getItem(PREFIX + scope);
    if (!raw || raw.length > MAX_BYTES) return null;
    const value: unknown = JSON.parse(raw);
    if (
      !record(value) ||
      !string(value.provider, 160) ||
      !choices(value.config) ||
      (value.mcpOverrides !== undefined && !mcpOverrides(value.mcpOverrides)) ||
      (value.isolation !== "local" && value.isolation !== "worktree") ||
      (value.base !== null && !string(value.base, 4096)) ||
      (value.projectRoot != null && !string(value.projectRoot, 4096)) ||
      (value.routeId != null && !string(value.routeId, 160)) ||
      (value.localProvider !== undefined && !string(value.localProvider, 160)) ||
      (value.optionsContext !== undefined && !string(value.optionsContext, 65536)) ||
      (value.thoughtLevels !== undefined &&
        (!record(value.thoughtLevels) ||
          Object.keys(value.thoughtLevels).length > 64 ||
          !Object.entries(value.thoughtLevels).every(([key, values]) => key.length <= 256 && choices(values))))
    )
      return null;
    return {
      provider: value.provider,
      config: value.config,
      ...(mcpOverrides(value.mcpOverrides) ? { mcpOverrides: value.mcpOverrides } : {}),
      isolation: value.isolation as Draft["isolation"],
      base: value.base as string | null,
      ...(value.projectRoot !== undefined ? { projectRoot: value.projectRoot as string | null } : {}),
      ...(value.routeId !== undefined ? { routeId: value.routeId as string | null } : {}),
      ...(typeof value.localProvider === "string" ? { localProvider: value.localProvider } : {}),
      ...(typeof value.optionsContext === "string" ? { optionsContext: value.optionsContext } : {}),
      ...(value.thoughtLevels ? { thoughtLevels: value.thoughtLevels as Draft["thoughtLevels"] } : {}),
      ...(typeof value.isolationChosen === "boolean" ? { isolationChosen: value.isolationChosen } : {}),
    };
  } catch {
    return null;
  }
}

export function writePreviousDraftSettings(scope: string, draft: Draft | null): void {
  try {
    const text = draft && JSON.stringify(draft);
    if (text && text.length <= MAX_BYTES) localStorage.setItem(PREFIX + scope, text);
    else localStorage.removeItem(PREFIX + scope);
  } catch {
    /* The in-memory recovery remains available when storage is unavailable. */
  }
}
