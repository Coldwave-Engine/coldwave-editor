(function (origin, dark, css = "", initialTokens = {}) {
  if (location.origin !== origin || window.top !== window) return;
  const names = new Set([
    "bg",
    "elevated",
    "input",
    "hover",
    "fg",
    "muted",
    "border",
    "border-strong",
    "success",
    "warning",
    "danger",
    "font",
    "font-size",
    "fg-strong",
    "button-bg",
    "button-hover",
    "button-height",
    "control-height",
    "field-height",
    "row-height",
    "radius-control",
    "radius-row",
    "font-size-small",
    "font-size-tiny",
    "space-2",
    "space-3",
    "space-4",
  ]);
  let theme = dark ? "dark" : "light";
  let tokens = {};
  let root;
  let previousMode;
  let previousMarker;
  let disposed = false;
  const previousValues = new Map();
  const style = document.createElement("style");
  style.textContent = css;
  const applyRoot = () => {
    if (disposed) return;
    root = document.documentElement;
    if (!root) return;
    if (!watchingRoot) {
      previousMode = root.getAttribute("data-theme");
      previousMarker = root.getAttribute("data-coldwave-crew");
      watchRoot();
    }
    if (root.dataset.theme !== theme) root.dataset.theme = theme;
    if (!tokens.bg || !tokens.fg) return;
    if (!style.isConnected) root.append(style);
    root.dataset.coldwaveCrew = "compact";
    for (const [name, value] of Object.entries(tokens)) {
      const key = `--tc-${name}`;
      if (!previousValues.has(key))
        previousValues.set(key, [root.style.getPropertyValue(key), root.style.getPropertyPriority(key)]);
      root.style.setProperty(key, value);
    }
  };
  const setTheme = (dark, values = tokens) => {
    if (disposed) return;
    theme = dark ? "dark" : "light";
    if (values && typeof values === "object") {
      tokens = Object.fromEntries(
        Object.entries(values).filter(
          ([name, value]) =>
            names.has(name) &&
            typeof value === "string" &&
            value.length <= 400 &&
            !/[<>{};\\\x00-\x1f]|url\s*\(/i.test(value),
        ),
      );
    }
    try {
      localStorage.setItem("crew.theme", theme);
      window.dispatchEvent(new StorageEvent("storage", { key: "crew.theme", newValue: theme }));
    } catch {
      /* The document still follows the IDE if storage is unavailable. */
    }
    applyRoot();
  };
  window.__coldwaveCrewSetTheme = setTheme;
  let watchingRoot = false;
  const observer = new MutationObserver(applyRoot);
  function watchRoot() {
    observer.disconnect();
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    watchingRoot = true;
  }
  setTheme(dark, initialTokens);
  if (!watchingRoot) observer.observe(document, { childList: true, subtree: true });
  const dispose = () => {
    disposed = true;
    observer.disconnect();
    style.remove();
    if (root) {
      for (const [key, [value, priority]] of previousValues) {
        if (value) root.style.setProperty(key, value, priority);
        else root.style.removeProperty(key);
      }
      for (const [key, value] of [
        ["data-theme", previousMode],
        ["data-coldwave-crew", previousMarker],
      ]) {
        if (value === null) root.removeAttribute(key);
        else if (value !== undefined) root.setAttribute(key, value);
      }
    }
    if (window.__coldwaveCrewSetTheme === setTheme) delete window.__coldwaveCrewSetTheme;
    window.removeEventListener("pagehide", dispose);
  };
  window.addEventListener("pagehide", dispose, { once: true });
  return dispose;
});
