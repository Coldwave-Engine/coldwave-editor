/** The complete opening path is stubbed before the click; no second detect masks a failed opening. */
import type { Page } from "@playwright/test";
import { GAMES, stubHome } from "./homeFixture";
import { stubStudioEngine } from "./studioFixture";

export async function prepareArrival(page: Page, delayed = true) {
  await stubHome(page);
  await page.getByTestId("start-stage").waitFor({ state: "visible" });
  await stubStudioEngine(page, { root: `${GAMES}/ballast` });
  await page.evaluate((delayed) => {
    const h = window.__ipc.handlers;
    h.engine_keep_moment = () => null;
    h.engine_come_back = ({ step }) => h.engine_seek_recorded!({ step: step ?? 384 });
    h.close_project = () => null;
    const start = h.engine_start!;
    const ready = new Promise<void>((resolve) => {
      window.__arrivalReady = resolve;
    });
    if (delayed)
      h.engine_start = async (args) => {
        await ready;
        return start(args);
      };
    const animate = Element.prototype.animate;
    window.__arrivalAnimations = [];
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (document.querySelector("[data-travel]")) {
        animation.pause();
        animation.currentTime = 0;
        window.__arrivalAnimations.push(animation);
      }
      return animation;
    };
  }, delayed);
}

export async function finishArrival(page: Page) {
  await page.evaluate(() => {
    window.__arrivalAnimations.forEach((animation) => animation.finish());
    window.__arrivalAnimations = [];
  });
}

export async function closeArrival(page: Page) {
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("file.closeProject");
  });
}

declare global {
  interface Window {
    __arrivalAnimations: Animation[];
    __arrivalReady: () => void;
    __answerReturn: () => void;
  }
}
