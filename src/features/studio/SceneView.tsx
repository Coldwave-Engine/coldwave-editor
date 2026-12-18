import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { T } from "@/ui";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { useOwnToolWindowHeader } from "@/workbench/toolwindows/ToolWindows";
import { AssetsPane, useAssets } from "./Assets";
import { byLayer, LayersList, useDrawn } from "./Layers";
import { useStudioLayout } from "./layout";
import { usePaint } from "./paint";
import { useStudio } from "./store";
import { useListPages } from "./listPages";
import { drawerOf } from "./drawers";
import { useReadThingScript } from "./thingScript";
import { is3D } from "./space";
import { TilesPane } from "./TilePaint";
import { AddButton } from "./AddButton";
import { useArrangement } from "./arrangement";
import { ClipList } from "./ClipList";
import { useClips } from "./clipStore";
import { ThingsList } from "./ThingsList";
import { PartyColumn } from "./PartyColumn";
import { usePartyCount } from "./partyLines";
import { useParty } from "./party";
import { ExportChecks } from "./ExportView";
import { useShip } from "./ship";
import { ReadThings, useReadCount } from "./ReadOnly";
import { useUnopened } from "./Unopened";
import { useOnlyRead } from "./onlyRead";
import kit from "@/ui/kit/Kit.module.css";
import { useHeldThings } from "./HandsOnPicture";
import hands from "./Hands.module.css";
import { thingsOnTrial, useTrialFiles } from "./trialFiles";
import styles from "./Studio.module.css";
import { placed } from "./placeNames";

/**
 * The picked thing's script, read by the one row that names it: a pick draws that row and the one
 * picked before, where a row's end that changed with each pick drew every row in view again.
 */
const PickedScript = createContext<string | null>(null);

function ScriptOf({ id }: { id: string }) {
  const picked = useStudio((s) => s.selection === id);
  const file = useContext(PickedScript);
  return picked && file ? <span data-script-row={id}>{file}</span> : null;
}

/**
 * The left column, one pane at full height with three views: the things of the running game,
 * the same things by the layer they are drawn on, and the game's assets. In the Game layout the column has no window title:
 * each pane's head names it. The things are the same short list the surface opens over the
 * picture.
 */
export function SceneView({ view: given }: { view?: "party" | "things" | "layers" | "assets"; id?: string } = {}) {
  const tx = useTx();
  useOwnToolWindowHeader(useStudioLayout((s) => s.layout === "studio"));
  const phase = useStudio((s) => s.phase);
  const scene = useStudio((s) => s.scene);
  const things = useStudio((s) => s.entities.length);
  // While the list comes in pages: how many have come of the engine's count, and no number
  // until the engine has said its count.
  const paging = useListPages((s) => (s.reading ? (s.count === null ? "" : `${s.have}/${s.count}`) : null));
  const [come, all] = paging ? paging.split("/") : [];
  const [chosen, setView] = useState<"things" | "layers" | "assets">(given && given !== "party" ? given : "things");
  // Party is the column's when it is asked for, here or from the conversation's head: one door.
  const partyShown = useParty((s) => s.tab === "party");
  const view = partyShown ? "party" : chosen;
  // Slid out from the rail, the column shows the view its mark asked for.
  useEffect(() => {
    if (given === "party") useParty.setState({ tab: "party" });
    else if (given) {
      useParty.setState({ tab: "inspector", picked: null });
      setView(given);
    }
  }, [given]);
  // Opened only to read: the things are the ones the scene's text writes.
  // So are those of a game that did not open, the one its problem is written in marked.
  const unopened = useUnopened();
  const unrun = useOnlyRead() || (unopened !== null && phase !== "ready");
  const written = useReadCount();
  const inGame = useStudioLayout((s) => s.layout === "studio");
  // Painting shows the layers, and the tiles under them; the view before comes back after.
  const painting = usePaint((s) => s.entity !== null);
  const before = useRef<typeof chosen | null>(null);
  useEffect(() => {
    if (painting) {
      before.current ??= chosen;
      useParty.setState({ tab: "inspector", picked: null });
      setView("layers");
    } else if (before.current) {
      setView(before.current);
      before.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [painting]);
  // The Animation layout: the assets, and the clips of the picture shown under them.
  const clips = useArrangement((s) => s.arrangement === "animation") && inGame;
  useEffect(() => {
    if (clips) {
      before.current ??= chosen;
      useParty.setState({ tab: "inspector", picked: null });
      setView("assets");
    } else if (before.current && !painting) {
      setView(before.current);
      before.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips]);
  const sheet = useClips((s) => s.sheet);
  // What is drawn where, read only while the Layers tab shows it: asked, it is the whole picture.
  const drawn = useDrawn(view === "layers");
  // Whose hand is on which thing, the same map while it says the same: each write of a hand
  // (an edit's own among them) makes the map anew.
  const heldNow = useHeldThings();
  const heldSaid = JSON.stringify([...heldNow]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const held = useMemo(() => heldNow, [heldSaid]);
  const changedLines = useTrialFiles((s) => s.changedLines);
  const fromFiles = useStudio((s) => s.entities);
  // The things on trial, the same set while they are the same ones: a trial's lines read again
  // after each save draw the list again only when another thing comes on trial or leaves it.
  const trialIds = useMemo(
    () => [...thingsOnTrial(fromFiles, changedLines)].sort().join("\n"),
    [fromFiles, changedLines],
  );
  const onTrial = useMemo(() => new Set(trialIds ? trialIds.split("\n") : []), [trialIds]);
  const assets = useAssets();
  // A thing's kind is what its parts draw, read with the things: the same from the first paint on.
  const drawers = useStudio((s) => s.drawers);
  const scriptFile = useReadThingScript()?.file ?? null;
  const solid = useStudio((s) => is3D(s.components));
  // Looked up for the rows asked, never made for every thing: a world of 100,000 made a map of
  // all of them each time the list grew by a page.
  const kinds = useMemo(() => ({ get: (id: string) => drawerOf(drawers[id], solid) }), [drawers, solid]);
  // What a docked row of Things shows at its end, and whose hand is on a thing: the same
  // functions until what they read changes, so the list is not drawn again for the column's sake.
  const right = useCallback(
    (id: string) => {
      const on = held.get(id);
      if (on && on.mark !== "earlier") {
        return (
          <span className={hands.rowWho} data-tone={on.tone} data-hand-row={id}>
            {on.who}
          </span>
        );
      }
      // A thing whose own lines in its scene file differ on trial says so.
      if (onTrial.has(id))
        return (
          <span className={hands.rowWho} data-tone="blu" data-trial-row={id}>
            {tx("on trial")}
          </span>
        );
      // The picked thing names its script, as the frame's tree does (F1: "hero.luau").
      return <ScriptOf id={id} />;
    },
    [held, onTrial, tx],
  );
  const handOf = useCallback(
    (id: string) => {
      const on = held.get(id);
      return on && on.mark !== "earlier" ? { agent: on.who, tone: on.tone } : null;
    },
    [held],
  );
  const tab = (id: typeof view, name: string) => (
    <button
      type="button"
      role="tab"
      data-scene-tab={id}
      aria-selected={view === id}
      className={view === id ? kit.title : styles.otherTab}
      onClick={() => {
        if (id === "party") return useParty.setState({ tab: "party" });
        useParty.setState({ tab: "inspector", picked: null });
        setView(id);
      }}
    >
      {name}
    </button>
  );
  // Everyone on the game: the people and agents Party lists.
  const onGame = usePartyCount((s) => s.count);
  // The count in the head is of what the tab shows.
  const count =
    view === "party"
      ? onGame === null
        ? null
        : tx`${onGame} on this game`
      : view === "things"
        ? phase === "ready"
          ? paging === null
            ? things
            : paging
              ? tx`${come} of ${all}`
              : null
          : unrun
            ? written
            : null
        : view === "layers"
          ? drawn && byLayer(drawn).length
          : assets && assets.length;
  // While the export is shown in the Game layout, the column is its checks, in the things' place.
  const exportOpen = useShip((s) => s.open);
  const exportShown = exportOpen && inGame;
  if (exportShown)
    return (
      <div className={styles.scene}>
        <ExportChecks />
      </div>
    );
  return (
    <div className={styles.scene}>
      <div className={styles.thingsPane} role="region" aria-label={tx("Things")}>
        <div className={kit.head}>
          <span role="tablist" aria-label={tx("Things")} className={styles.tabs}>
            {tab("party", tx("Party"))}
            {tab("things", tx("Things"))}
            {/* On Party the head is frame 6's: Party, Things, and everyone on the game. */}
            {view !== "party" && tab("layers", tx("Layers"))}
            {view !== "party" && tab("assets", tx("Assets"))}
          </span>
          <span className={kit.grow} />
          {count !== null && (
            <span
              className={kit.count}
              data-testid={view === "things" ? "studio-things" : undefined}
              title={view === "things" && !unrun ? (things === 1 ? tx("1 thing") : tx`${things} things`) : undefined}
            >
              {count}
            </span>
          )}
          <AddButton view={view} ready={phase === "ready"} scene={scene} />
        </div>
        {view === "party" ? (
          <PartyColumn />
        ) : view === "assets" ? (
          <AssetsPane
            assets={assets}
            // In the Animation layout a picture's tile shows its clips; the one shown is the one chosen.
            chosen={clips ? (sheet ?? null) : undefined}
            onChoose={clips ? (path) => void executeAction("studio.clip.sheet", { image: path }) : undefined}
          />
        ) : unrun && view === "things" ? (
          <ReadThings at={unopened ?? undefined} />
        ) : phase !== "ready" ? (
          <p className={styles.quiet}>
            <T>
              {phase === "none" ? "Open a Coldwave project to see what is in its game." : "The game is not running."}
            </T>
          </p>
        ) : view === "things" ? (
          <PickedScript.Provider value={scriptFile}>
            <ThingsList
              docked
              kinds={kinds}
              // Whose hand is on a thing, at its row's end; on a shut kind, at the kind's.
              right={right}
              handOf={handOf}
            />
          </PickedScript.Provider>
        ) : (
          <LayersList drawn={drawn} />
        )}
      </div>
      {painting && <TilesPane />}
      {clips && !painting && <ClipList />}
    </div>
  );
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ SceneView });
