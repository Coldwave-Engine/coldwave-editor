// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
const translate = vi.hoisted(() => vi.fn((text: string) => text));
vi.mock("@/platform/i18n", () => ({ tx: translate }));
import { browserErrorText } from "./errors";

beforeEach(() => {
  translate.mockReset().mockImplementation((text: string) => text);
});

describe("Browser error localization", () => {
  it("routes fixed native and domain errors through translation without changing English", () => {
    const paths = [
      "crates/ide-web/src/browser/service.rs",
      "crates/ide-web/src/browser/artifacts.rs",
      "crates/ide-web/src/browser/profiles.rs",
      "crates/ide-web/src/browser/types.rs",
      "crates/ide-host/src/ops/browser.rs",
      "src-tauri/src/browser_surface.rs",
      "src-tauri/src/browser_surface/macos.rs",
      "src-tauri/src/browser_surface/raw_view.rs",
      "src-tauri/src/commands/browser.rs",
    ];
    const messages = new Set(["cancelled"]);
    for (const path of paths) {
      const source = readFileSync(new URL("../../../" + path, import.meta.url), "utf8").split("#[cfg(test)]")[0]!;
      const patterns = [
        /IdeError::(?:unavailable|invalid|not_found)\(\s*"([^"]+)"/g,
        /IdeError::new\(\s*ErrorKind::\w+,\s*"([^"]+)"/g,
        /reason:\s*Some\("([^"]+)"/g,
        /"(Browser (?:navigation did not finish|content process terminated)[^"]+)"/g,
      ];
      for (const pattern of patterns) for (const match of source.matchAll(pattern)) messages.add(match[1]!);
      for (const match of source.matchAll(/storage_error\("([^"]+)"\)/g))
        messages.add("browser profile storage: " + match[1]!);
    }
    for (const message of messages) {
      translate.mockClear();
      expect(browserErrorText(new Error(message))).toBe(message);
      expect(translate).toHaveBeenCalledExactlyOnceWith(message);
    }
  });
  it("translates unsupported platform and terminated content process messages", () => {
    translate.mockImplementation((text) => "translated: " + text);
    for (const message of [
      "Native browser preview is available on macOS only",
      "Browser content process terminated; reload to continue",
    ])
      expect(browserErrorText(message)).toBe("translated: " + message);
  });
  it("translates only the native surface prefix and preserves OS details verbatim", () => {
    translate.mockImplementation(() => "浏览器视图：");
    const detail = "WKErrorDomain code=102: /tmp/example {detail}\n原生错误";
    expect(browserErrorText(new Error("Browser surface: " + detail))).toBe("浏览器视图： " + detail);
    expect(translate).toHaveBeenCalledExactlyOnceWith("Browser surface:");
  });
  it("translates the profile storage prefix while retaining OS details", () => {
    translate.mockImplementation(() => "浏览器配置存储：");
    expect(browserErrorText("browser profile storage: Permission denied (os error 13)")).toBe(
      "浏览器配置存储： Permission denied (os error 13)",
    );
    expect(translate).toHaveBeenCalledExactlyOnceWith("Browser profile storage:");
  });
  it("leaves unknown OS and page error text unchanged", () => {
    const message = "NSURLErrorDomain error -1004: http://127.0.0.1:5173/";
    expect(browserErrorText(new Error(message))).toBe(message);
    expect(translate).not.toHaveBeenCalled();
  });
});
