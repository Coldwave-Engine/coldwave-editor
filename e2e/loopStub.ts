/** Loop in the stubbed engine, as the door has it: on, playing goes along the run kept and
 *  starts it again; a key in a lap ends the run kept at that step, and Loop with it. */
import type { Page } from "@playwright/test";

export async function stubLoop(page: Page) {
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const studio = window.__studio as typeof window.__studio & { looping?: boolean };
    h.engine_set_loop = ({ on }) => {
      studio.looping = on as boolean;
      return null;
    };
    const setInput = h.engine_set_input!;
    h.engine_set_input = (args) => {
      if (studio.looping) {
        studio.looping = false;
        studio.played = studio.step;
      }
      return setInput(args);
    };
  });
}
