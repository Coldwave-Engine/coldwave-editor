/**
 * Coldwave opens on its landing (the game you left, with Continue), not straight into the last
 * project: "Reopen projects on startup" is off in a fresh profile (the branding step writes the
 * default, scripts/fork_branding.py `_REOPEN_DEFAULTS`), and does what it says once turned on.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const openProject = vi.fn();
let settings: unknown = null;

vi.mock("@/platform/ipc", async (orig) => {
  const real = await orig<typeof import("@/platform/ipc")>();
  return {
    ...real,
    isTauri: () => true,
    commands: { ...real.commands, settingsGet: async () => settings },
  };
});
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "main" }) }));
vi.mock("@/platform/project", async (orig) => {
  const real = await orig<typeof import("@/platform/project")>();
  return { ...real, openProject: (p: string) => openProject(p) };
});

const { DEFAULT_SETTINGS, validateSettings } = await import("@/features/settings/model/schema");
const { provideStartupLaunch, useProject } = await import("@/platform/project");
const { reopenLastProject, _resetSessionForTests } = await import("@/features/welcome/session");

beforeEach(() => {
  openProject.mockReset();
  useProject.setState({ project: null, lightEdit: false });
  sessionStorage.clear();
  localStorage.clear();
  // A game was open when the app last quit.
  localStorage.setItem("openidea.session.openProject", "/Users/me/Games/ballast");
  provideStartupLaunch(Promise.resolve());
});

describe("the first start", () => {
  it("is off in a fresh profile's settings", () => {
    expect(DEFAULT_SETTINGS.general.reopenLastProject).toBe(false);
    expect(validateSettings({}).general.reopenLastProject).toBe(false);
  });

  it("opens on the landing, with the game left in front, when nothing was set", async () => {
    settings = { general: {} };
    _resetSessionForTests();
    await reopenLastProject();
    expect(openProject).not.toHaveBeenCalled();
  });

  it("opens on the landing when settings cannot be read and no preference was kept", async () => {
    settings = null;
    _resetSessionForTests();
    await reopenLastProject();
    expect(openProject).not.toHaveBeenCalled();
  });

  it("reopens the last game once the person turned it on", async () => {
    settings = { general: { reopenLastProject: true } };
    _resetSessionForTests();
    await reopenLastProject();
    expect(openProject).toHaveBeenCalledWith("/Users/me/Games/ballast");
  });

  it("keeps a preference turned on where there are no settings", async () => {
    settings = null;
    localStorage.setItem("openidea.welcome.reopenLastProject", "true");
    _resetSessionForTests();
    await reopenLastProject();
    expect(openProject).toHaveBeenCalledWith("/Users/me/Games/ballast");
  });
});
