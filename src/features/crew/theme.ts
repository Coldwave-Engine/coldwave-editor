import { resolveTokenColor, toRgb } from "@/platform/cssColor";

const COLORS = {
  bg: "--bg-island",
  elevated: "--bg-elev",
  input: "--bg-input",
  hover: "--bg-hover",
  fg: "--fg",
  "fg-strong": "--fg-strong",
  "button-bg": "--bg-control-secondary",
  "button-hover": "--bg-control-secondary-hover",
  muted: "--fg-muted",
  border: "--border",
  "border-strong": "--border-strong",
  success: "--success",
  warning: "--warning",
  danger: "--danger",
} as const;

/** Only presentation values cross into Crew's isolated document. */
export function crewThemeTokens(root: HTMLElement = document.documentElement): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const [name, token] of Object.entries(COLORS)) {
    const color = resolveTokenColor(token, root);
    if (color) tokens[name] = toRgb(color);
  }
  const css = getComputedStyle(root);
  for (const [name, token] of [
    ["font", "--font-ui"],
    ["font-size", "--fs-ui"],
    ["button-height", "--h-button"],
    ["control-height", "--h-control"],
    ["field-height", "--h-field"],
    ["row-height", "--h-row"],
    ["radius-control", "--radius-control"],
    ["radius-row", "--radius-row"],
    ["font-size-small", "--fs-small"],
    ["font-size-tiny", "--fs-tiny"],
    ["space-2", "--space-2"],
    ["space-3", "--space-3"],
    ["space-4", "--space-4"],
  ] as const) {
    const value = css.getPropertyValue(token).trim();
    if (value && value.length <= 400 && !/[<>{};\\]|url\s*\(/i.test(value)) tokens[name] = value;
  }
  return tokens;
}
