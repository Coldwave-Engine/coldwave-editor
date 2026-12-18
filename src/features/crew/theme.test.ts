import { afterEach, expect, it, vi } from "vitest";
import theme from "../../../crates/ide-web/src/crew-theme.js?raw";

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  delete document.documentElement.dataset.theme;
  localStorage.removeItem("crew.theme");
});
type CrewWindow = Window & { __coldwaveCrewSetTheme(dark: boolean, tokens?: Record<string, string>): void };

it("applies the IDE mode before Crew initializes and updates without navigation", async () => {
  const storage = vi.fn();
  window.addEventListener("storage", storage);
  try {
    dispose = new Function(`return ${theme}`)()(location.origin, true);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("crew.theme")).toBe("dark");
    (window as unknown as CrewWindow).__coldwaveCrewSetTheme(false);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(storage).toHaveBeenLastCalledWith(expect.objectContaining({ key: "crew.theme", newValue: "light" }));
  } finally {
    window.removeEventListener("storage", storage);
  }
});
it("keeps the document on the IDE mode without fighting other windows over storage", async () => {
  dispose = new Function(`return ${theme}`)()(location.origin, true);
  localStorage.setItem("crew.theme", "light");
  document.documentElement.dataset.theme = "light";
  await vi.waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"));
  expect(localStorage.getItem("crew.theme")).toBe("light");
});
it("does not change a page of another origin", () => {
  new Function(`return ${theme}`)()("https://login.example.test", true);
  expect(document.documentElement.dataset.theme).toBeUndefined();
  expect(localStorage.getItem("crew.theme")).toBeNull();
});

it("updates a bounded palette without replacing Crew's controls or draft", () => {
  const input = document.createElement("textarea");
  input.value = "Keep my Crew message";
  document.body.append(input);
  try {
    dispose = new Function(`return ${theme}`)()(location.origin, true, "html[data-coldwave-crew]{color:var(--tc-fg)}", {
      bg: "rgb(25, 25, 25)",
      fg: "rgb(220, 220, 220)",
      font: "system-ui",
      unknown: "red",
      input: "url(https://example.test)",
    });
    expect(document.documentElement.dataset.coldwaveCrew).toBe("compact");
    expect(document.documentElement.style.getPropertyValue("--tc-unknown")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--tc-input")).toBe("");
    (window as unknown as CrewWindow).__coldwaveCrewSetTheme(false, { bg: "white", fg: "black" });
    expect(document.documentElement.style.getPropertyValue("--tc-bg")).toBe("white");
    expect(input.isConnected).toBe(true);
    expect(input.value).toBe("Keep my Crew message");
    expect(document.querySelectorAll("style")).toHaveLength(1);
  } finally {
    input.remove();
  }
});

it("restores pre-existing presentation when the adapter is disposed", () => {
  const root = document.documentElement;
  root.style.setProperty("--tc-bg", "original", "important");
  root.dataset.coldwaveCrew = "previous";
  dispose = new Function(`return ${theme}`)()(location.origin, true, "body {}", { bg: "black", fg: "white" });
  dispose?.();
  dispose = undefined;
  expect(root.dataset.coldwaveCrew).toBe("previous");
  expect(root.style.getPropertyValue("--tc-bg")).toBe("original");
  expect(root.style.getPropertyPriority("--tc-bg")).toBe("important");
  expect(document.querySelectorAll("style")).toHaveLength(0);
  root.style.removeProperty("--tc-bg");
  delete root.dataset.coldwaveCrew;
});

it("updates host control metrics in place and restores them on disposal", () => {
  const root = document.documentElement;
  dispose = new Function(`return ${theme}`)()(location.origin, false, "body {}", {
    bg: "white",
    fg: "black",
    "button-height": "28px",
    "row-height": "24px",
    "radius-control": "6px",
  });
  const style = document.querySelector("style");
  (window as unknown as CrewWindow).__coldwaveCrewSetTheme(false, {
    bg: "white",
    fg: "black",
    "button-height": "24px",
    "row-height": "20px",
    "radius-control": "6px",
  });
  expect(root.style.getPropertyValue("--tc-button-height")).toBe("24px");
  expect(root.style.getPropertyValue("--tc-row-height")).toBe("20px");
  expect(root.style.getPropertyValue("--tc-radius-control")).toBe("6px");
  expect(document.querySelector("style")).toBe(style);
  dispose?.();
  dispose = undefined;
  expect(root.style.getPropertyValue("--tc-button-height")).toBe("");
  expect(root.style.getPropertyValue("--tc-row-height")).toBe("");
});
