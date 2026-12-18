import { afterEach, beforeEach, expect, it } from "vitest";
import { usePlatform } from "./platformInfo";
import { useProject } from "./project";
import { setSplashStatus, watchSplashStatus } from "./splashStatus";

const status = () => document.querySelector(".splash-status")?.textContent;
const version = () => document.querySelector(".splash-version")?.textContent;

beforeEach(() => {
  document.body.innerHTML =
    '<div id="splash"><span class="splash-status"></span><span class="splash-version"></span></div>';
  useProject.setState({ opening: false, openingPath: null });
  usePlatform.setState({ version: null });
});
afterEach(() => {
  document.body.innerHTML = "";
});

it("names a project being opened, and nothing once it is open", () => {
  const off = watchSplashStatus();
  expect(status()).toBe("");
  useProject.setState({ opening: true, openingPath: "/games/pong" });
  expect(status()).toBe("Opening the project");
  useProject.setState({ opening: false, openingPath: null });
  expect(status()).toBe("");
  off();
  useProject.setState({ opening: true, openingPath: "/games/pong" });
  expect(status()).toBe("");
});

it("shows the version once the backend has told it", () => {
  const off = watchSplashStatus();
  expect(version()).toBe("");
  usePlatform.setState({ version: "0.1.48" });
  expect(version()).toBe("0.1.48");
  off();
});

it("lets a feature name its own step, and does nothing after the splash has left", () => {
  setSplashStatus("Starting the engine");
  expect(status()).toBe("Starting the engine");
  setSplashStatus(null);
  expect(status()).toBe("");
  document.getElementById("splash")?.remove();
  expect(() => setSplashStatus("First frame")).not.toThrow();
});
