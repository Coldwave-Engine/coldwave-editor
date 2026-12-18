/**
 * A spec as a busy machine runs it. With COLDWAVE_E2E_THROTTLE set to a rate (6 is a gate's
 * load), the workbench's page runs with its CPU slowed that many times (Chrome's own throttle,
 * `Emulation.setCPUThrottlingRate`) from the moment the workbench is up: what a spec waits on
 * by time rather than by a signal shows itself here. Off by default, and never in the gate.
 *
 *   COLDWAVE_E2E_THROTTLE=6 OPENIDEA_E2E_PORT=4796 CI=1 pnpm exec playwright test e2e/x.spec.ts --repeat-each 6 --workers 1
 */
import type { Page } from "@playwright/test";

export async function throttle(page: Page): Promise<void> {
  const rate = Number(process.env.COLDWAVE_E2E_THROTTLE ?? "");
  if (!Number.isFinite(rate) || rate <= 1) return;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
}
