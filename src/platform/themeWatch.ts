/**
 * Watching the active IDE theme: built-in theme, palette theme, plugin theme
 * and accent all live as attributes / inline style on the root element.
 */

/** Theme identity includes colours, fonts and metrics exported to existing plugin frames. */
export function themeKey(): string {
  const root = document.documentElement;
  const { theme = "", contrast = "", colorTheme = "", pluginTheme = "" } = root.dataset;
  const accent = root.style.getPropertyValue("--accent");
  // The UI font (the custom one, or its fallback once loaded) is part of how a theme renders.
  const css = getComputedStyle(root);
  const font = css.getPropertyValue("--font-ui");
  const header = css.getPropertyValue("--h-header");
  const overrides = root.getAttribute("style") ?? "";
  return `${theme}|${contrast}|${colorTheme}|${pluginTheme}|${accent}|${font}|${root.hasAttribute("data-compact")}|${header}|${overrides}`;
}

/** Calls `cb` when root theme, compact-mode or inline token attributes change. */
export function subscribeTheme(cb: () => void): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  const observer = new MutationObserver(cb);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-contrast", "data-color-theme", "data-plugin-theme", "data-compact", "style"],
  });
  return () => observer.disconnect();
}
