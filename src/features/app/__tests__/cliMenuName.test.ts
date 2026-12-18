import { afterEach, expect, it, vi } from "vitest";
import { _resetI18nForTests, setLocale, SUPPORTED_LOCALES } from "@/platform/i18n";
import { buildMenuConfig } from "../menuBridge";

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ listen: async () => () => {} }),
}));

afterEach(() => _resetI18nForTests());

// The menu names the terminal command as it is installed, in every language.
// This test stood in upstream's menuBridge.test.ts until 26 Nov 2026.
it.each(SUPPORTED_LOCALES)("keeps the installed CLI name in native %s menu labels", async (locale) => {
  await setLocale(locale);
  for (const os of ["macos", "windows", "linux"] as const) {
    const { labels } = buildMenuConfig(os);
    for (const key of ["menu.app.installCli", "menu.app.uninstallCli"]) {
      expect(labels[key]).toContain("'coldwave'");
      expect(labels[key]).not.toContain("openidea");
    }
  }
});
