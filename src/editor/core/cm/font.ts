import { EditorView } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import type { EditorSettings } from "@/platform/ipc";
import { editorPrefs } from "@/platform/editorSettings";
import { BUNDLED_MONO_FAMILY, monoFontFamily } from "@/platform/fonts";

// One theme per set of values: a theme made per call mounts new rules for every editor, and the page restyles.
const fontThemes = new Map<string, Extension>();
function fontVarsTheme(vars: Record<string, string>): Extension {
  const key = JSON.stringify(vars);
  let theme = fontThemes.get(key);
  if (!theme) fontThemes.set(key, (theme = EditorView.theme({ "&": vars })));
  return theme;
}

export function fontExtension(settings: EditorSettings | undefined): Extension {
  const vars: Record<string, string> = {};
  const prefs = editorPrefs({ editor: settings });
  const family = settings?.fontFamily;
  const fallback = prefs.fallbackFont.trim();
  if ((family && family !== BUNDLED_MONO_FAMILY) || fallback) {
    vars["--openidea-editor-font"] = monoFontFamily(family, fallback, "var(--font-mono)");
  }
  if (settings?.fontSize) {
    vars["--openidea-editor-font-size"] = `${settings.fontSize}px`;
    vars["--openidea-editor-base-size"] = `${settings.fontSize}px`;
  }
  if (settings?.lineHeight) {
    vars["--openidea-editor-line-height"] = `${settings.lineHeight}px`;
    vars["--openidea-editor-base-line"] = `${settings.lineHeight}px`;
  }
  const attrs: Record<string, string> = {};
  const entries = Object.entries(vars);
  if (entries.length) attrs.style = entries.map(([k, v]) => `${k}: ${v}`).join("; ");
  if (prefs.ligatures) attrs.class = "cm-openidea-ligatures";
  return [
    Object.keys(attrs).length ? EditorView.editorAttributes.of(attrs) : [],
    // The same variables as a theme: tooltips (completion, parameter info, hover docs) render
    // in a container outside the editor that carries its theme classes, not its attributes.
    entries.length ? fontVarsTheme(vars) : [],
  ];
}
