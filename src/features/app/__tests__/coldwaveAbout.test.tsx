import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { BuildInfo } from "@/platform/ipc";
import { AboutOverlay as upstreamOverlay, showAbout, useAbout } from "../AboutDialog";
import { aboutFacts, AboutOverlay, engineSays, ColdwaveAbout } from "../ColdwaveAbout";

const engineStatus = vi.hoisted(() => vi.fn());
const copied = vi.hoisted(() => vi.fn(async (_text: string) => {}));
const BUILD: BuildInfo = vi.hoisted(() => ({
  version: "0.1.48",
  build: "dev",
  profile: "debug",
  os: "macos",
  arch: "aarch64",
  tauri: "2.12.4",
  updates: false,
}));
const CONFIG = "/Users/me/Library/Application Support/coldwave";
const ENGINE = "0.0.1 r59 (commit 0502bda95149, source 314accc5e6f13a62)";

vi.mock("@/platform/ipc", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/platform/ipc")>();
  return {
    ...original,
    isTauri: () => true,
    call: (promise: Promise<unknown>) => promise,
    commands: {
      ...original.commands,
      engineStatus,
      appBuildInfo: async () => BUILD,
      appInfo: async () => ({ configDir: CONFIG }),
    },
  };
});
vi.mock("@/platform/platformInfo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/platformInfo")>()),
  guessOs: () => "macos",
}));
vi.mock("@/platform/clipboard", () => ({ writeClipboardText: copied }));

const status = (over: { frost?: string | null; frostVersion?: string | null }) => ({
  project: null,
  frost: null,
  frostProblem: null,
  running: false,
  playing: false,
  ...over,
});

/** The names About itself must not say: the project the editor is built on, and whose icons it carries. */
const UPSTREAM = /open\s?idea|intellij|jetbrains|\bIDE\b/i;

beforeEach(() => {
  engineStatus.mockReset().mockResolvedValue(status({ frost: "/usr/local/bin/frost", frostVersion: ENGINE }));
  useAbout.setState({ open: false });
  copied.mockClear();
});

describe("about", () => {
  it("lists the editor's version and the engine's, each under its own name", () => {
    expect(aboutFacts(BUILD, { state: "version", text: ENGINE }, CONFIG)).toEqual([
      ["Editor", "0.1.48, build dev (debug)"],
      ["Engine", ENGINE],
      ["Platform", "macOS aarch64"],
      ["Runtime", "Tauri 2.12.4"],
      ["Configuration", CONFIG],
    ]);
    expect(aboutFacts(BUILD, { state: "none" }, null)[1]).toEqual(["Engine", "no engine found"]);
    expect(aboutFacts(BUILD, { state: "silent" }, null)[1]).toEqual(["Engine", "the engine tool did not answer"]);
    expect(aboutFacts(null, { state: "none" }, null)).toEqual([
      ["Engine", "no engine found"],
      ["Platform", "macOS"],
    ]);
  });

  it("names Coldwave alone, with the engine's version and the way to the acknowledgements", async () => {
    render(<ColdwaveAbout onClose={() => {}} />);
    const about = await screen.findByTestId("about");
    await waitFor(() => expect(about).toHaveTextContent(`Engine:${ENGINE}`));
    expect(about).toHaveTextContent("Editor:0.1.48, build dev (debug)");
    expect(about).toHaveTextContent(
      "A game engine and its editor. Games are text, scripted in Luau, and test themselves.",
    );
    expect(about).toHaveTextContent(
      "Coldwave is source available. The editor is licensed under Apache-2.0, the engine under the Coldwave License.",
    );
    expect(about).toHaveTextContent(`Configuration:${CONFIG}`);
    expect(within(about).getByRole("button", { name: "Acknowledgements" })).toBeInTheDocument();
    // Beside the icon, the name is the logo kit's wordmark.
    expect(within(about).getByRole("img", { name: "Coldwave" })).toBeInTheDocument();
    const dialog = screen.getByRole("dialog", { name: "About Coldwave" });
    expect(dialog.textContent).not.toMatch(UPSTREAM);
    expect(dialog.textContent).not.toMatch(/coldwave studio/i);
  });

  it("reads the engine's version from the engine's status", () => {
    expect(engineSays(status({ frost: "/bin/frost", frostVersion: ENGINE }))).toEqual({
      state: "version",
      text: ENGINE,
    });
    expect(engineSays(status({ frost: "/bin/frost", frostVersion: null }))).toEqual({ state: "silent" });
    expect(engineSays(status({ frost: "/bin/frost" }))).toEqual({ state: "silent" });
    expect(engineSays(status({}))).toEqual({ state: "none" });
    expect(engineSays(null)).toEqual({ state: "none" });
  });

  it("is the window the app shows for About, in place of upstream's", async () => {
    expect(AboutOverlay).not.toBe(upstreamOverlay);
    render(<AboutOverlay />);
    expect(screen.queryByTestId("about")).toBeNull();
    act(() => showAbout());
    expect(await screen.findByTestId("about")).toBeInTheDocument();
  });

  it("says so plainly when there is no engine", async () => {
    engineStatus.mockResolvedValue(status({}));
    render(<ColdwaveAbout onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("about")).toHaveTextContent("Engine:no engine found"));
  });

  it("copies the versions and the platform", async () => {
    render(<ColdwaveAbout onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("about")).toHaveTextContent(`Engine:${ENGINE}`));
    fireEvent.click(screen.getByRole("button", { name: "Copy Info" }));
    await waitFor(() => expect(copied).toHaveBeenCalled());
    expect(copied.mock.calls[0]![0]).toBe(
      [
        "Coldwave",
        "Editor: 0.1.48, build dev (debug)",
        `Engine: ${ENGINE}`,
        "Platform: macOS aarch64",
        "Runtime: Tauri 2.12.4",
        `Configuration: ${CONFIG}`,
      ].join("\n"),
    );
  });

  it("keeps what the editor is built on behind Acknowledgements, as the repository's own files say it", async () => {
    render(<ColdwaveAbout onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Acknowledgements" }));
    const notices = await screen.findByTestId("acknowledgements");
    // The upstream project's copyright and licence, and the icon set's notice with its disclaimer.
    expect(notices).toHaveTextContent(/Copyright © 2026 \w+ contributors/);
    expect(notices).toHaveTextContent("Licensed under the Apache License 2.0");
    expect(notices).toHaveTextContent("Includes icons from the IntelliJ Platform (Apache-2.0).");
    expect(notices).toHaveTextContent("Not affiliated with JetBrains.");
    // NOTICE, THIRD_PARTY_LICENSES.md and LICENSE, whole.
    await waitFor(() => expect(notices).toHaveTextContent("Copyright 2000-2026 JetBrains s.r.o. and contributors."));
    // Our own notice that this is a modified version of upstream, beside upstream's.
    expect(notices).toHaveTextContent("Coldwave's editor is a modified version of");
    expect(notices).toHaveTextContent("Third-party licenses");
    expect(notices).toHaveTextContent("Simple Icons");
    expect(notices).toHaveTextContent("TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByTestId("about")).toBeInTheDocument();
  });
});
