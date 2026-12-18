import { useToolWindowShown } from "@/workbench/contributions";
import { useOwnToolWindowHeader } from "@/workbench/toolwindows/ToolWindows";
import { InspectorView } from "./InspectorView";
import { ExportInspector } from "./ExportView";
import { useStudioLayout } from "./layout";
import { useParty } from "./party";
import { TwoHandsCard } from "./TwoHandsCard";
import { LandingCard } from "./LandingCard";
import { PartyAgentCard } from "./PartyPane";
import { useShip } from "./ship";
import { usePaint } from "./paint";
import { PaintInspector } from "./TilePaint";
import { AssetCard } from "./AssetsDock";
import { SceneCard, useEmptyScene } from "./EmptyScene";
import { useStudio } from "./store";
import { useDock } from "./dock";
import { useLibrary } from "./library";
import { useArrangement } from "./arrangement";
import { ClipInspector } from "./ClipInspector";

/**
 * The top pane of the right column in the Game view: the picked thing, or how to pick one when
 * nothing is picked; or, with Party shown in the left column and an agent picked there, that
 * agent's card. There it is part of the column, so the window's own title row is left out.
 * Docked among the files it is a tool window like any other. Closed, it shows nothing: the card
 * in the picture is the picked thing's then, and only one answers.
 */
export function ContextPane() {
  const game = useStudioLayout((s) => s.layout === "studio");
  useOwnToolWindowHeader(game);
  const shown = useToolWindowShown();
  // Party's one door is the left column (agents frame 6): with an agent picked there, this pane
  // is that agent's card; else the picked thing.
  const picked = useParty((s) => (s.tab === "party" ? s.picked : null));
  // While the export is shown, the top of the column is the picked target's inspector.
  const exportShown = useShip((s) => s.open) && game;
  if (!shown) return null;
  if (exportShown) return <ExportInspector />;
  if (game && picked)
    return (
      <TwoHandsCard rowKey={picked}>
        <LandingCard rowKey={picked}>
          <PartyAgentCard rowKey={picked} />
        </LandingCard>
      </TwoHandsCard>
    );
  return <InspectorContent />;
}

/**
 * What the inspector shows: the picked clip in the Animation layout, the map and its stroke while a map is painted, a file picked in
 * the assets until a thing is picked again, an empty scene's own card while nothing is in it
 * and nothing is picked, else the picked thing.
 */
export function InspectorContent() {
  const painting = usePaint((s) => s.entity !== null);
  const picked = useLibrary((s) => s.picked !== null);
  const file = useDock((s) => s.panel === "assets") && picked;
  const bare = useEmptyScene();
  const thing = useStudio((s) => s.selection !== null);
  // The Animation layout: the picked clip, whatever is picked in the game.
  const clips = useArrangement((s) => s.arrangement === "animation");
  if (clips) return <ClipInspector />;
  if (painting) return <PaintInspector />;
  if (file) return <AssetCard />;
  if (bare && !thing) return <SceneCard />;
  return <InspectorView />;
}
