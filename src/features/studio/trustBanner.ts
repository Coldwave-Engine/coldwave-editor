/**
 * A game opened only to read says so in its transport, with the other answer beside it: while
 * a game layout is on screen the workbench's own banner of that is kept off it, and put back
 * for every other layout. The banner is taken out of the workbench's list and held here,
 * so the workbench itself is as upstream has it.
 */
import { useChromeFilter } from "@/workbench/chromeFilter";
import { useContributions } from "@/workbench/contributions";
import { oursOnScreen } from "./layout";

const BANNER = "project.restrictedMode";

export function installTrustBanner(): () => void {
  let held: ReturnType<typeof banner> = undefined;
  const settle = () => {
    const ours = oursOnScreen(useChromeFilter.getState().filter);
    const shown = banner();
    if (ours && shown) {
      held = shown;
      useContributions.setState((s) => {
        const workbenchBanners = new Map(s.workbenchBanners);
        workbenchBanners.delete(BANNER);
        return { workbenchBanners };
      });
    } else if (!ours && held && !shown) {
      const back = held;
      held = undefined;
      useContributions.setState((s) => ({ workbenchBanners: new Map(s.workbenchBanners).set(BANNER, back) }));
    }
  };
  const offFilter = useChromeFilter.subscribe(settle);
  const offBanners = useContributions.subscribe(settle);
  settle();
  return () => {
    offFilter();
    offBanners();
    if (held && !banner()) {
      const back = held;
      held = undefined;
      useContributions.setState((s) => ({ workbenchBanners: new Map(s.workbenchBanners).set(BANNER, back) }));
    }
  };
}

function banner() {
  return useContributions.getState().workbenchBanners.get(BANNER);
}
