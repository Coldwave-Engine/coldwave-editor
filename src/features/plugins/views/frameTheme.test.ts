import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { frameTheme } from "./frame";

let style: HTMLStyleElement;
let attributes: Array<[string, string]>;

beforeEach(() => {
  attributes = [...document.documentElement.attributes].map(({ name, value }) => [name, value]);
  document.documentElement.removeAttribute("style");
  document.documentElement.removeAttribute("data-compact");
  style = document.createElement("style");
  style.textContent = readFileSync("src/styles/tokens.css", "utf8");
  document.head.append(style);
});

afterEach(() => {
  style.remove();
  const root = document.documentElement;
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  for (const [name, value] of attributes) root.setAttribute(name, value);
});

describe.each(["light", "dark"])("packaged view metrics in %s mode", (theme) => {
  it.each([false, true])("exports the actual host stylesheet at compact=%s", (compact) => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.toggleAttribute("data-compact", compact);
    const result = frameTheme();
    expect(result.dark).toBe(theme === "dark");
    expect(result.vars["--openidea-fg"]).toMatch(/^rgb\(/);
    expect(result.vars).toMatchObject({
      "--openidea-font-size": "13px",
      "--openidea-font-size-small": "12px",
      "--openidea-font-size-tiny": "11px",
      "--openidea-header-height": compact ? "32px" : "40px",
      "--openidea-control-height": "24px",
      "--openidea-control-height-small": "20px",
      "--openidea-button-height": compact ? "24px" : "28px",
      "--openidea-field-height": compact ? "24px" : "28px",
      "--openidea-row-height": compact ? "22px" : "24px",
      "--openidea-list-row-height": compact ? "22px" : "24px",
      "--openidea-tab-height": compact ? "24px" : "28px",
      "--openidea-radius-small": "4px",
      "--openidea-radius-control": compact ? "3px" : "6px",
      "--openidea-radius-row": "4px",
      "--openidea-radius-popup": "8px",
      "--openidea-space-2": "8px",
      "--openidea-space-3": "12px",
      "--openidea-space-4": "16px",
    });
  });
});

it("uses customized metrics without exposing private tokens or declaration escapes", () => {
  const root = document.documentElement;
  root.style.setProperty("--h-field", "31px");
  root.style.setProperty("--space-2", "10px");
  root.style.setProperty("--fs-small", "14px");
  root.style.setProperty("--radius-control", "x}</style><script>alert(1)</script>");
  root.style.setProperty("--private-plugin-token", "private");
  const { vars } = frameTheme();
  expect(vars["--openidea-field-height"]).toBe("31px");
  expect(vars["--openidea-space-2"]).toBe("10px");
  expect(vars["--openidea-font-size-small"]).toBe("14px");
  expect(vars).not.toHaveProperty("--openidea-radius-control");
  expect(vars).not.toHaveProperty("--private-plugin-token");
  expect(Object.keys(vars).every((name) => name.startsWith("--openidea-"))).toBe(true);
});
