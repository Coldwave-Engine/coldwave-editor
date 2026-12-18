/* global document, localStorage, window */
// Runs after upstream's boot.js, before any stylesheet: the splash is light or dark as the
// system is when the editor follows it (Sync with OS, on in a fresh profile). boot.js puts back
// the theme the last window showed, which was the other mode's if the system changed since; and
// with nothing kept yet (the first start) the page's own light. The app keeps whether it follows
// (src/features/start/themeFollows.ts). With nothing kept at all it is the first start, which
// follows; a profile from before that kept a theme and no answer keeps boot.js's until the app
// writes one. An external file because the CSP forbids inline scripts.
try {
  const root = document.documentElement;
  const said = localStorage.getItem("coldwave.themeFollowsOs");
  const follows = said === null ? localStorage.getItem("openidea.theme") === null : said !== "false";
  const dark = follows && window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const shown = (root.dataset.theme ?? "light").startsWith("dark");
  if (follows && window.matchMedia && dark !== shown) {
    // The kept colours and palette are the other mode's: the base theme's own stand in.
    root.dataset.theme = dark ? "dark" : "light";
    delete root.dataset.contrast;
    delete root.dataset.colorTheme;
    delete root.dataset.pluginTheme;
    delete root.dataset.pluginThemeKind;
    for (const id of ["openidea-boot-colors", "openidea-plugin-theme"]) document.getElementById(id)?.remove();
  }
} catch {
  /* storage unavailable */
}
