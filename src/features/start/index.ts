/** The landing shown while no project is open; it takes the welcome slot from the upstream welcome feature. */
import { registerActions } from "@/platform/actions";
import { provideWelcomeBar, provideWelcomeView, registerOverlay } from "@/workbench/contributions";
import { startActions } from "./actions";
import { NameDialog } from "./NamePanel";
import { Landing } from "./Landing";
import { LandingBar } from "./LandingBar";
import { StartFind } from "./StartFind";
import { askToRun, TrustQuestion } from "./Trust";
import { GamesWithin } from "./GamesBelow";
import { provideProjectTrustPrompt } from "@/platform/projectTrust";
import { rememberThemeFollowsOs } from "./themeFollows";

export function activate(): () => void {
  const disposers = [
    provideWelcomeView(Landing),
    provideWelcomeBar(LandingBar),
    registerOverlay({ id: "start.nameGame", component: NameDialog }),
    // Coldwave's own question for a folder from elsewhere, in place of upstream's.
    provideProjectTrustPrompt(askToRun),
    registerOverlay({ id: "start.trust", component: TrustQuestion }),
    registerOverlay({ id: "start.within", component: GamesWithin }),
    registerOverlay({ id: "start.find", component: StartFind }),
    registerActions(startActions()),
    // The next start's splash is light or dark as the system is while the editor follows it.
    rememberThemeFollowsOs(),
  ];
  return () => disposers.reverse().forEach((d) => d());
}
