import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import clsx from "clsx";
import { useShallow } from "zustand/react/shallow";
import { executeAction } from "@/platform/actions";
import type { EngineComponentValues } from "@/platform/ipc";
import { setContext } from "@/platform/context";
import { OVER_GAME_CONTEXT } from "./actions";
import { showContextMenu, T, type MenuItem } from "@/ui";
import { spaceHeld, useLens, wholeScale } from "./lens";
import { Handles } from "./ThingHandles";
import { MeasureLayer } from "./Measure";
import { useTool } from "./handles";

/** A drag on the picture moves the view: with Pan in hand, or Space held with any tool. */
const panHand = () => spaceHeld() || useTool.getState().tool === "pan";
import { useTx } from "@/platform/i18n";
import { attachCanvas, lastShown } from "./frames";
import { isBound } from "./keyboard";
import { KeyMap } from "./KeyMap";
import { pointerIsTheGames, pointerMoved, pointerPressed } from "./pointer";
import { useToolWindowLayout } from "@/workbench/toolwindows/store";
import { useDock } from "./dock";
import { useStudioLayout } from "./layout";
import { outlinedByCollider } from "./boxes";
import { useSameData } from "./settled";
import { boxOnPicture, displayToGame, INSPECTOR_WINDOW, OWN_KEYS } from "./model";
import { stopOf } from "./stop";
import { StopCard } from "./StopCard";
import { ReadStage } from "./ReadOnly";
import { useOnlyRead } from "./onlyRead";
import { useUnopened } from "./Unopened";
import { StopMarks } from "./StopHeld";
import { PauseMarks } from "./StopPanel";
import { useArrangement } from "./arrangement";
import { ClipSheet } from "./ClipSheet";
import { TopView } from "./TopView";
import { useHeld } from "./held";
import { PauseCard } from "./PauseCard";
import { usePause } from "./pause";
import { keyChanged, setKeyboard, setShown, useStudio } from "./store";
import { useSurface } from "./surface";
import { ThingCard } from "./ThingCard";
import { Shortcuts } from "./Shortcuts";
import { ThingsList, useThingName } from "./ThingsList";
import { useAxes } from "./move3d";
import { is3D } from "./space";
import { Rulers } from "./Rulers";
// Each draws again only when what it reads or is handed changed, not each time the stage does.
import {
  CompareGhosts,
  CopiesSeen,
  EditsLine,
  Eye,
  GameSurround,
  HandsOnPicture,
  KeptSteps,
  NotesOnPicture,
  PathAheadOnPicture,
  PictureAxes,
  PictureBodies,
  PictureCamera,
  PictureCars,
  PictureEye,
  PictureGrid,
  PictureInterface,
  PictureRings,
  PictureSizes,
  PictureSolids,
  PixelCard,
  RecordingTag,
  SnapGuide,
  TestCard,
  ToolStrip,
  TriesSeen,
  TrialTag,
  ZoomCorner,
} from "./stageParts";
import kit from "@/ui/kit/Kit.module.css";
import { useTwoHandsComparison } from "./twoHandsCompare";
import { BeforeAfter, CompareTag } from "./BeforeAfter";
import { useEachShown } from "./CopiesSeen";
import { useTrial } from "./trial";
import { Thread } from "./Thread";
import { usePaint } from "./paint";
import { hiddenBox, hoverAt, usePick } from "./pick";
import { useWhy } from "./why";
import { PaintTags, TileCells } from "./TilePaint";
import { useShip } from "./ship";
import { ExportView } from "./ExportView";
import { PhoneView } from "./PhoneView";
import { usePhone } from "./phone";
import { AssetViewer } from "./AssetViewer";
import { useViewer } from "./viewer";
import { usePictureDrop } from "./AssetsDock";
import { EmptyScene, useEmptyScene } from "./EmptyScene";
import { FindAnything } from "./FindAnything";
import { pictureColumn, RAIL_WIDTH, useNarrow } from "./narrow";
import { PaneRail } from "./PaneRail";
import "./CodeGame.module.css";
import { useDepthRoom } from "./DepthRoom";
import { FirstPictureLine, StartingLine } from "./StartingLine";
import styles from "./Surface.module.css";
import { placed } from "./placeNames";
import { thingById } from "./thingIndex";

/**
 * The one surface: the game fills it, and the thread runs under it. The same component is
 * the Game layout's whole window and the game's tab in the Code layout.
 */
export function DisplayEditor() {
  return <GameSurface />;
}

function GameSurface({ docked = false }: { docked?: boolean }) {
  // Keys act on what the pointer is over: over the game, Space plays and Escape lets go of the pick.
  const surface = useRef<HTMLDivElement>(null);
  const over = useRef(false);
  const hover = (wanted: boolean) => {
    // Over a file in the viewer the pointer is not over the game: Space is the viewer's, never the game's Play.
    const on = wanted && useViewer.getState().path === null;
    if (over.current === on) return;
    over.current = on;
    setContext(OVER_GAME_CONTEXT, on);
  };
  // A surface drawn under a pointer that is already there gets no "enter": it asks, and any
  // movement over it says so too. Without this Space does nothing until the pointer leaves and returns.
  useEffect(() => {
    if (surface.current?.matches(":hover")) hover(true);
    return () => hover(false);
  }, []);
  // The export stands in place of the game; the game stays, unseen, and draws nothing meanwhile.
  // Docked beside the files, the game stays the game: the export has the Game layout's room.
  const exportShown = useShip((s) => s.open) && !docked;
  // The phone stands in place of the game the same way, over the export when both are asked;
  // beside the text too, where a saved script goes to it.
  const phoneShown = usePhone((s) => s.shown);
  // A file looked at stands in place of the game too, which stays as it was, unseen (viewer.ts).
  // Opened from the export (its largest file), the file stands over it; shut, the export is there again.
  const viewing = useViewer((s) => s.path !== null);
  const model = useViewer((s) => !!s.path && /\.(?:glb|gltf)$/i.test(s.path));
  useEffect(() => {
    if (viewing) hover(false);
    else if (surface.current?.matches(":hover")) hover(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewing]);
  const railed = useNarrow((s) => s.rail) && !docked;
  const tight = useNarrow((s) => s.tight) && !docked;
  // How wide the picture's column is: under 700 its tools fold and the foot keeps its marks only.
  useEffect(() => {
    const el = surface.current;
    if (!el || docked || typeof ResizeObserver !== "function") return;
    const watch = new ResizeObserver(() => pictureColumn(el.clientWidth - (railed ? RAIL_WIDTH : 0)));
    watch.observe(el);
    return () => watch.disconnect();
  }, [docked, railed]);
  return (
    <div
      ref={surface}
      className={styles.surface}
      data-testid="studio-surface"
      data-docked={docked || undefined}
      data-railed={railed || undefined}
      data-tight={tight || undefined}
      onPointerEnter={() => hover(true)}
      onPointerMove={() => hover(true)}
      onPointerLeave={() => hover(false)}
    >
      {railed && <PaneRail />}
      <FindAnything />
      <div className={styles.played} hidden={(!viewing && (exportShown || phoneShown)) || (viewing && !model)}>
        {viewing && model ? <AssetViewer overExport={exportShown} /> : <Stage docked={docked} />}
        <Thread />
      </div>
      {exportShown && !viewing && <ExportView />}
      {phoneShown && !viewing && <PhoneView />}
      {viewing && !model && <AssetViewer overExport={exportShown} />}
    </div>
  );
}

function Stage({ docked: beside = false }: { docked?: boolean }) {
  const tx = useTx();
  const phase = useStudio((s) => s.phase);
  const picture = useStudio((s) => s.picture);
  const drawing = useStudio((s) => s.drawing);
  const stop = useStudio(useShallow(stopOf));
  const eachCopy = useEachShown();
  const unrun = useOnlyRead();
  // A game that did not open: its frame, empty, and the problem under it (Unopened.tsx).
  const unopened = useUnopened() !== null && !beside;
  // A script that failed part way through a step holds the game in view: it is not dimmed.
  const held = useHeld();
  const arrangement = useArrangement((s) => s.arrangement);
  const pause = usePause((s) => s.pause);
  const stoppedPanel = useDock((s) => s.panel === "stopped");
  const list = useSurface((s) => s.list);
  const shortcuts = useSurface((s) => s.shortcuts);
  const frameRef = useRef<HTMLDivElement>(null);
  const playing = useStudio((s) => s.playing);
  const selection = useStudio((s) => s.selection);
  // The picked thing is the one a held script ran for (the Debug layout picks it): outlined in red.
  const pickedHeld = useStudio(
    (s) =>
      pause?.entity != null &&
      [thingById(s.entities, s.selection)].some((e) => e && (e.id === pause.entity || e.name === pause.entity)),
  );
  // A thing's Rotation turns its handles: the number alone, not every value of the thing.
  const turn = useStudio((s) => turnOf(s.values));
  const live = useStudio((s) => s.live);
  // A tilemap being painted has the pointer and the tools' letters; its strip is the only panel.
  const painting = usePaint((s) => s.entity !== null);
  const empty = useEmptyScene();
  // A field waits for a press on a thing: the pointer says so over the picture.
  const linking = usePick((s) => s.link !== null);
  // An answer to "Why?" stands in the card: asked from the picture's menu, the card opens for it.
  const answering = useWhy((s) => s.ask !== null);
  const view = useStudio((s) => s.view);
  const drop = usePictureDrop(frameRef, picture, view, playing || stop !== null);
  const keys = useStudio((s) => s.keys);
  const keyLines = useStudio((s) => s.keyLines);
  const keysProblem = useStudio((s) => s.keysProblem);
  const keyboard = useStudio((s) => s.keyboard);
  const stageRef = useRef<HTMLDivElement>(null);
  // In the Game layout the picture is fitted at a whole number of screen pixels to one of
  // the game's; a game larger than the stage is fitted to it.
  const fit = useWholeFit(stageRef, picture, !beside);
  // A 3D game's picture fills its pane: no band round an eye's, the frame's inset round the game camera's.
  const depthRoom = useDepthRoom(beside);
  const smooth = useStudio((s) => s.info?.filter === "linear");
  const docked = useToolWindowLayout((s) => Object.values(s.visible).includes(INSPECTOR_WINDOW));
  // A playing game draws only while the Display can be seen: not in a hidden tab or a
  // minimised window, and not behind another editor.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let inView = true;
    const tell = () => setShown(inView && document.visibilityState === "visible");
    const watcher =
      typeof IntersectionObserver === "function"
        ? new IntersectionObserver((entries) => {
            inView = entries.at(-1)?.isIntersecting ?? true;
            tell();
          })
        : null;
    watcher?.observe(stage);
    document.addEventListener("visibilitychange", tell);
    tell();
    return () => {
      watcher?.disconnect();
      document.removeEventListener("visibilitychange", tell);
      setShown(false);
    };
  }, []);
  // A game that became ready while nobody could see it has drawn nothing: ask for its picture.
  useEffect(() => {
    if (phase === "ready" && !picture) void executeAction("studio.game.draw");
  }, [phase, picture]);
  const canPlay = Boolean(keys?.length);
  // The card in the picture is the inspector of this layout; docked, the inspector is the card.
  const card = useStudioLayout((s) => s.layout === "studio") && !docked;
  // The outline is where the engine draws the thing: read with the values the Inspector
  // shows, current while paused, and while playing only when they are being read again.
  // Kept while it is where it was: a read of the boxes that moved nothing draws nothing again.
  const outline = useStudio(
    useSameData((s) => {
      if (!selection || !picture || (playing && !live)) return null;
      const box = s.boxes.find((b) => b.id === selection);
      // A 3D thing with a collider is outlined by that collider (`PictureSolids`), not by a box.
      return box && !outlinedByCollider(box) ? boxOnPicture(box, picture) : null;
    }),
  );

  const key = (e: KeyboardEvent<HTMLDivElement>, down: boolean) => {
    // A game with no actions never has the keyboard, but its picture's own keys (the views, the
    // tools' letters) are its picture's all the same while it has the focus.
    if (!keyboard && canPlay) return;
    if (e.key === "Escape") {
      // Escape lets go of the picked thing first; pressed again, it gives the keys back.
      if (down && painting) void executeAction("studio.tiles.stop");
      else if (down && selection) void executeAction("studio.clearSelection");
      else if (down) e.currentTarget.blur();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // A paused game cannot answer its keys: with a thing picked, the arrows move that thing.
    // In a 3D game a step across the picture is no step along x or y: the arrows step it along
    // the arrow in hand (under the pointer, or picked by its letter), and do nothing with none.
    const axis = solid ? (useAxes.getState().hover ?? useAxes.getState().picked) : null;
    if (
      !playing &&
      (!solid || axis !== null) &&
      selection &&
      e.code.startsWith("Arrow") &&
      !(e.metaKey || e.ctrlKey || e.altKey)
    ) {
      const way = e.code.slice("Arrow".length).toLowerCase();
      if (down) void executeAction(`studio.nudge.${way}${e.shiftKey ? "Far" : ""}`);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // Nor is it reading its keys: the tools' letters are the tools', whatever the game binds,
    // and Delete is the picked thing's. A playing game has all its keys.
    if (!playing && !(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)) {
      const edit = painting
        ? (PAINT_KEYS[e.code] ?? null)
        : e.key === "Backspace" || e.key === "Delete"
          ? selection && "studio.thing.delete"
          : (THING_KEYS[e.code] ?? null);
      // X, Y and Z take an arrow of a 3D thing in hand while Move shows them, a ring while Turn
      // does, or a handle while Size does.
      const letter = AXIS_KEYS[e.code];
      const tool = useTool.getState().tool;
      if (
        !edit &&
        letter &&
        solid &&
        selection &&
        !painting &&
        (tool === "move" || tool === "rotate" || tool === "scale")
      ) {
        if (down && !e.repeat) void executeAction("studio.axis.pick", { axis: letter });
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (edit) {
        if (down && !e.repeat) void executeAction(edit);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
    if (!isBound(keys ?? [], e.code) || e.metaKey || e.ctrlKey || e.altKey) return;
    // The game's keys do nothing else while it has the keyboard (no scrolling, no shortcuts).
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) keyChanged(e.code, down);
  };

  const twoHands = useTwoHandsComparison();
  const trialComparing = useTrial((s) => s.comparing);
  const comparing = trialComparing || twoHands !== null;
  const lens = useLens();
  const also = useStudio((s) => s.also);
  const hoverBox = usePick((s) => s.hover);
  const hiddenBoxes = usePick((s) => s.hidden);
  const hoverNear = usePick((s) => s.near);
  const hover = useMemo(() => {
    if (!hoverBox || !picture) return null;
    const on = boxOnPicture(hoverBox, picture);
    // A 3D thing that passes the camera (the ground) has a box as wide as the picture: no box
    // of it is drawn, and its name stands by the pointer, not at a corner far from it.
    const wide = "projected" in hoverBox && hoverBox.projected === true && hoverBox.fills;
    const tag =
      wide && hoverNear
        ? { left: (hoverNear.x / picture.width) * 100, top: (1 - hoverNear.y / picture.height) * 100 }
        : { left: on.left, top: on.top };
    return { id: hoverBox.id, boxed: !wide && !outlinedByCollider(hoverBox), tag, ...on };
  }, [hoverBox, hoverNear, picture]);
  const hidden = useMemo(
    () => (picture ? hiddenBoxes.map((b) => ({ id: b.id, ...boxOnPicture(b, picture) })) : []),
    [hiddenBoxes, picture],
  );
  // A picked thing that draws nothing has no box to outline: it is marked where it stands, as
  // Unseen marks it, so it is never picked with nothing to show for it. A mark is not pulled at.
  // In a 3D game a place has depth: no box on the picture is worked out from x and y there. The
  // thing is outlined by its collider, or marked where the camera sees its place (`PictureSolids`).
  const solid = useStudio((s) => is3D(s.components));
  const stood = useStudio(
    useSameData((s) => {
      if (outline || !selection || !picture || playing || solid) return null;
      const box = hiddenBox(selection, s.values, view, picture);
      return box && boxOnPicture(box, picture);
    }),
  );
  const found = selection && !playing ? hidden.find((o) => o.id === selection) : undefined;
  const marked = outline ?? found ?? stood;
  const changing = useTool((s) => s.busy);
  // The other picked things are outlined like the first.
  const others = useStudio(
    useSameData((s) =>
      picture && !playing
        ? s.boxes
            .filter((b) => also.includes(b.id) && !outlinedByCollider(b))
            .map((b) => ({ id: b.id, ...boxOnPicture(b, picture) }))
        : [],
    ),
  );
  // A drag that moved the view is not a click on a thing.
  const dragged = useRef(false);
  const draggedOn = useCallback(() => (dragged.current = true), []);
  // The thing whose card a right-click closed; a click on a thing opens its card again.
  const [shut, setShut] = useState<string | null>(null);
  // What a press would pick is outlined under the pointer: asked once a frame at most, of a
  // paused game that nothing else has in hand.
  const pointed = useRef(0);
  const point = (e: { clientX: number; clientY: number; buttons: number }) => {
    if (!picture || !frameRef.current || playing || painting || comparing || stop || e.buttons) return;
    const rect = frameRef.current.getBoundingClientRect();
    const at = displayToGame(rect, picture, e.clientX - rect.left, e.clientY - rect.top);
    cancelAnimationFrame(pointed.current);
    pointed.current = requestAnimationFrame(() => void hoverAt(at));
  };
  // While the playing game has the keys, the pointer is the game's (pointer.ts): a press is
  // its button and where the pointer is goes to the game's two pointer actions.
  const toGame = (e: PointerEvent<HTMLDivElement>) => {
    if (!picture || !frameRef.current || !pointerIsTheGames()) return;
    const rect = frameRef.current.getBoundingClientRect();
    const at = displayToGame(rect, picture, e.clientX - rect.left, e.clientY - rect.top);
    if (at) pointerMoved(at);
  };
  const pick = (e: MouseEvent<HTMLDivElement>) => {
    if (pointerIsTheGames() || panHand()) return;
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    if (!picture || !frameRef.current) return;
    const rect = frameRef.current.getBoundingClientRect();
    const at = displayToGame(rect, picture, e.clientX - rect.left, e.clientY - rect.top);
    if (!at) return;
    // With the Why? tool a press asks what is drawn at that pixel, and why.
    if (useTool.getState().tool === "why") {
      void executeAction("studio.why.here", at);
      return;
    }
    // With Shift the thing joins the picked ones, or leaves them.
    void executeAction("studio.pickAt", e.shiftKey ? { ...at, add: true } : at);
  };
  // A drag that begins on the game itself, not on a picked thing, draws a box: what it
  // touches is picked.
  const band = useRef<{ x: number; y: number; add: boolean } | null>(null);
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const bandDown = (e: PointerEvent<HTMLDivElement>) => {
    if (playing || comparing || e.button !== 0 || panHand()) return;
    band.current = { x: e.clientX, y: e.clientY, add: e.shiftKey };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const bandMove = (e: PointerEvent<HTMLDivElement>) => {
    const from = band.current;
    const rect = frameRef.current?.getBoundingClientRect();
    if (!from || !rect) return;
    if (!box && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 4) return;
    dragged.current = true;
    // With the Why? tool a drag draws no band, and asks nothing: a press asks about one pixel.
    if (useTool.getState().tool === "why") return;
    setBox({
      left: Math.min(from.x, e.clientX) - rect.left,
      top: Math.min(from.y, e.clientY) - rect.top,
      width: Math.abs(e.clientX - from.x),
      height: Math.abs(e.clientY - from.y),
    });
  };
  const bandUp = (e: PointerEvent<HTMLDivElement>) => {
    const from = band.current;
    const rect = frameRef.current?.getBoundingClientRect();
    band.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!from || !rect || !picture || !box) return;
    setBox(null);
    // Frame units, y up: the picture's own pixels from its bottom-left corner.
    const x = (px: number) => ((px - rect.left) / rect.width) * picture.width;
    const y = (py: number) => (1 - (py - rect.top) / rect.height) * picture.height;
    void executeAction("studio.pickIn", {
      x0: x(from.x),
      y0: y(from.y),
      x1: x(e.clientX),
      y1: y(e.clientY),
      add: from.add,
    });
  };
  // The paused game is looked at closer with the wheel (or a pinch) about the pointer, and
  // moved with the wheel sideways, the middle button, or Space held while dragging.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const wheel = (e: WheelEvent) => {
      const s = useStudio.getState();
      if (s.playing || s.phase !== "ready" || !s.picture) return;
      if ((e.target as Element | null)?.closest("[data-over-picture]")) return;
      e.preventDefault();
      const box = stage.getBoundingClientRect();
      // The picture's middle is the middle of the band it is fitted in, inside the stage's padding.
      const style = getComputedStyle(stage);
      const pad = (side: "Left" | "Right" | "Top" | "Bottom") => parseFloat(style[`padding${side}`]) || 0;
      if (e.shiftKey || (e.deltaX !== 0 && !e.ctrlKey)) {
        void executeAction("studio.view.pan", { dx: -(e.deltaX || e.deltaY), dy: e.shiftKey ? 0 : -e.deltaY });
        return;
      }
      void executeAction("studio.view.zoom", {
        // A pinch reports small steps; a wheel notch larger ones.
        factor: Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)),
        x: e.clientX - (box.left + box.width / 2 + (pad("Left") - pad("Right")) / 2),
        y: e.clientY - (box.top + box.height / 2 + (pad("Top") - pad("Bottom")) / 2),
      });
    };
    stage.addEventListener("wheel", wheel, { passive: false });
    return () => stage.removeEventListener("wheel", wheel);
  }, []);
  const measuring = useTool((s) => s.tool === "measure");
  const panning = useTool((s) => s.tool === "pan");
  // A picked 3D thing's handles are out with Move, Turn or Size: no other thing is named over them.
  const handled =
    useTool((s) => s.tool === "move" || s.tool === "rotate" || s.tool === "scale") && solid && !!selection;
  const hand = useRef<{ x: number; y: number } | null>(null);
  const handDown = (e: PointerEvent<HTMLDivElement>) => {
    // Any press on the stage with the main button opens the card of what is picked again.
    if (e.button === 0) setShut(null);
    if (playing || !picture || !(e.button === 1 || (e.button === 0 && panHand()))) return;
    hand.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const handMove = (e: PointerEvent<HTMLDivElement>) => {
    const from = hand.current;
    if (!from) return;
    const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
    if (!dx && !dy) return;
    hand.current = { x: e.clientX, y: e.clientY };
    dragged.current = true;
    window.dispatchEvent(new Event("studio-view-dragged"));
    void executeAction("studio.view.pan", { dx, dy });
  };
  const handUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!hand.current) return;
    hand.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };
  // What can be done with a thing, where the pointer is: the thing there is picked first.
  const menu = async (e: MouseEvent<HTMLDivElement>) => {
    if (pointerIsTheGames()) return e.preventDefault();
    if (!picture || !frameRef.current || playing) return;
    e.preventDefault();
    const point = { x: e.clientX, y: e.clientY };
    const rect = frameRef.current.getBoundingClientRect();
    const at = displayToGame(rect, picture, e.clientX - rect.left, e.clientY - rect.top);
    // A right-click on one of several picked things is about all of them.
    const pin = (e.target as Element | null)?.closest("[data-grip]");
    if (at && !(pin && useStudio.getState().also.length)) await executeAction("studio.pickAt", at);
    // The menu is the card in short: the card closes, so two panels never lie over each other.
    setShut(useStudio.getState().selection);
    const picked = useStudio.getState().selection !== null;
    // Beside the thing, never over it: to its right, or to its left when there is no room.
    await new Promise((shown) => requestAnimationFrame(shown));
    const thing = frameRef.current?.querySelector("[data-entity]")?.getBoundingClientRect();
    if (picked && thing) {
      const right = thing.right + MENU_GAP;
      point.x = right + MENU_WIDTH <= window.innerWidth ? right : Math.max(0, thing.left - MENU_GAP - MENU_WIDTH);
      point.y = Math.max(thing.top, Math.min(point.y, thing.bottom));
    }
    const items: MenuItem[] = picked
      ? [
          { kind: "action", action: "studio.view.frame" },
          { kind: "action", action: "studio.thing.openSource", label: tx("Show in Code") },
          ...(at ? [{ kind: "action" as const, action: "studio.why.pixel", arg: at, label: tx("Why?") }] : []),
          { kind: "separator" },
          { kind: "action", action: "studio.thing.duplicate" },
          { kind: "action", action: "studio.thing.delete" },
        ]
      : [
          { kind: "action", action: "studio.view.fit" },
          { kind: "action", action: "studio.view.actual" },
          { kind: "separator" },
          { kind: "action", action: "studio.view.physics" },
          { kind: "action", action: "studio.view.unseen" },
        ];
    showContextMenu(point, items);
  };
  // The picked thing's name under its outline, and the name of what a press would pick over its own.
  const named = useThingName();
  // A held script's thing is named by its red mark alone.
  const tagged = !playing && !comparing && !stop && !pause && !painting;

  const stage = (
    <div
      className={styles.stage}
      ref={stageRef}
      data-stage=""
      style={depthRoom}
      data-hand={lens.zoom > 1 ? "" : undefined}
      data-pan={panning || undefined}
      // Moving the view is not a press on the game: the keys stay where they are.
      onMouseDownCapture={(e) => {
        if (!playing && (e.button === 1 || panHand())) e.preventDefault();
      }}
      // A drag that no click followed (the middle button's) must not swallow the next click.
      onPointerDownCapture={() => (dragged.current = false)}
      onPointerDown={handDown}
      onPointerMove={handMove}
      onPointerUp={handUp}
      onPointerCancel={handUp}
    >
      {!comparing && !stop && <KeptSteps />}
      {/* Assets › Make's tries fill the picture area below the stage's tools. */}
      {!comparing && !stop && <TriesSeen />}
      {/* Where agents each play their own copy: One game or each one's copy (agents frame 6). */}
      {!comparing && !stop && <CopiesSeen />}
      {/* The Animation layout: a picture's clips where the game was; the game stays, unseen. */}
      {arrangement === "animation" && !beside && <ClipSheet />}
      <GameSurround beside={beside} stage={stageRef} frame={frameRef} />
      {picture ? (
        <div
          ref={frameRef}
          className={styles.pic}
          style={{
            aspectRatio: `${picture.width} / ${picture.height}`,
            ["--ratio" as string]: picture.width / picture.height,
            ...(fit ? { ["--fit" as string]: `${fit}px` } : null),
            ...(lens.zoom > 1
              ? {
                  ["--zoom" as string]: lens.zoom,
                  transform: `translate(calc(-50% + ${lens.x}px), calc(-50% + ${lens.y}px))`,
                }
              : null),
          }}
          data-close={lens.zoom > 1 ? "" : undefined}
          data-working={selection || box ? "" : undefined}
          onClick={pick}
          onContextMenu={(e) => void menu(e)}
          onPointerDown={(e) => {
            pointerPressed(e.button, true);
            bandDown(e);
          }}
          onPointerMove={(e) => {
            bandMove(e);
            point(e);
            toGame(e);
          }}
          onPointerLeave={() => void hoverAt(null)}
          onPointerUp={(e) => {
            pointerPressed(e.button, false);
            bandUp(e);
          }}
          onPointerCancel={(e) => {
            pointerPressed(e.button, false);
            bandUp(e);
          }}
          // A picture dragged from the assets is drawn where it would go, and becomes a thing there.
          {...drop.handlers}
          // A double click opens the thing: a map to paint, anything else where it is written.
          onDoubleClick={() =>
            void executeAction(
              selection && useStudio.getState().values.some((c) => c.component === "Tilemap")
                ? "studio.tiles.paint"
                : "studio.thing.openSource",
            )
          }
          tabIndex={0}
          data-keyboard={keyboard || undefined}
          data-playing={playing || undefined}
          data-dimmed={stop && !held ? "" : undefined}
          data-linking={linking || undefined}
          {...{ [OWN_KEYS]: keyboard || undefined }}
          aria-label={
            canPlay
              ? tx("The game: focus it to play with the keyboard")
              : tx("The game: focus it for the keys of the views and the tools")
          }
          onFocus={canPlay ? () => setKeyboard(true) : undefined}
          // Focus taken for a moment and given straight back (the conversation coming up by
          // itself, `focus.ts`) leaves the keys held; the window or another place taking it lets go.
          onBlur={(e) => {
            const picture = e.currentTarget;
            queueMicrotask(() => {
              if (document.activeElement !== picture || !document.hasFocus()) setKeyboard(false);
            });
          }}
          onKeyDown={(e) => key(e, true)}
          onKeyUp={(e) => key(e, false)}
        >
          <canvas
            ref={attachCanvas}
            style={twoHands ? { visibility: "hidden" } : undefined}
            className={styles.picture}
            // A game that scales its pictures smoothly is shown so; pixel art keeps its edges,
            // but for a game shown smaller than its own pixels, where edges would break up.
            data-smooth={smooth || (fit !== null && fit * lens.zoom < picture.width) || undefined}
            role="img"
            aria-label={tx("The game")}
            width={picture.width}
            height={picture.height}
            data-step={lastShown()?.step}
          />
          {held && <StopMarks stop={held} />}
          {/* In the Debug layout the thing is picked: its outline and name say it, with no tag. */}
          {!stop && pause && <PauseMarks tag={arrangement !== "debug"} />}
          {(twoHands || (trialComparing && !stop)) && <BeforeAfter />}
          {painting && !stop && !comparing && <TileCells picture={picture} />}
          {empty && !stop && !painting && <EmptyScene />}
          {drop.ghost}
          {/* While a map is painted, the brush is what the picture shows of the pointer: no outline. */}
          {marked && !painting && (
            <span
              className={styles.pin}
              data-entity={selection}
              data-held={pickedHeld || undefined}
              style={{
                left: `${marked.left}%`,
                top: `${marked.top}%`,
                width: `${marked.width}%`,
                height: `${marked.height}%`,
              }}
            />
          )}
          {hover && hover.boxed && !playing && !painting && !comparing && !stop && (
            <span
              className={styles.pinHover}
              data-hover={hover.id}
              style={{
                left: `${hover.left}%`,
                top: `${hover.top}%`,
                width: `${hover.width}%`,
                height: `${hover.height}%`,
              }}
            />
          )}
          {!playing &&
            !comparing &&
            hidden.map((o) => (
              <span
                key={o.id}
                className={styles.pinUnseen}
                data-unseen={o.id}
                style={{
                  left: `${o.left}%`,
                  top: `${o.top}%`,
                  width: `${o.width}%`,
                  height: `${o.height}%`,
                }}
              />
            ))}
          {others.map((o) => (
            <span
              key={o.id}
              className={styles.pin}
              data-also={o.id}
              style={{
                left: `${o.left}%`,
                top: `${o.top}%`,
                width: `${o.width}%`,
                height: `${o.height}%`,
              }}
            />
          ))}
          {/* An agent's name on the thing its hand is on, and corners on what it changed before. */}
          {!stop && !painting && <HandsOnPicture picture={picture} />}
          {!stop && !painting && !comparing && <NotesOnPicture picture={picture} />}
          {!playing && !comparing && !stop && <PathAheadOnPicture picture={picture} />}
          {measuring && !solid && !playing && !comparing && !stop && !painting && <MeasureLayer size={picture} />}
          {outline && !solid && !playing && !comparing && !stop && !pause && !painting && (
            <Handles
              spot={outline}
              frame={frameRef}
              size={picture}
              turn={turn}
              onPress={() => setShut(null)}
              onDrag={() => (dragged.current = true)}
            />
          )}
          {box && (
            <span
              className={styles.band}
              style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
            />
          )}
          {marked && selection && tagged && !changing && (
            <span
              className={clsx(kit.name, styles.nameUnder)}
              data-name-of={selection}
              style={{ left: `${marked.left}%`, top: `${marked.top + marked.height}%` }}
            >
              {named(selection)}
            </span>
          )}
          {hover && hover.id !== selection && tagged && !handled && (
            <span
              className={clsx(kit.name, kit.nameNear, styles.nameOver)}
              data-name-of={hover.id}
              style={{ left: `${hover.tag.left}%`, top: `${hover.tag.top}%` }}
            >
              {named(hover.id)}
            </span>
          )}
          {!stop && !painting && keys !== null && (
            <span className={styles.hint} data-testid={canPlay ? "studio-hint" : "studio-keyboard-unavailable"}>
              <T>
                {!canPlay
                  ? "This game has no keys to play with"
                  : keyboard
                    ? "Keys go to the game · Esc gives them back"
                    : "Click to play · Esc gives the keys back"}
              </T>
              {canPlay && !keyboard && <KeyMap lines={keyLines} />}
            </span>
          )}
          {!stop && keys === null && keysProblem !== null && (
            <span className={styles.hint} title={keysProblem} data-testid="studio-keyboard-unavailable">
              <T>Keyboard play needs a newer engine</T>
            </span>
          )}
        </div>
      ) : unrun || unopened ? (
        // Opened only to read, or not opened at all: the game's frame, empty, and why.
        <ReadStage why={unopened ? tx("no picture: it did not open") : undefined} />
      ) : (
        // A running game with no picture yet (it started unseen) says nothing: the picture is on its way.
        !stop &&
        phase !== "ready" && (
          <div className={styles.idle}>
            <p className={styles.idleTitle}>
              <T>
                {phase === "none"
                  ? "No game here"
                  : phase === "starting"
                    ? "Starting the game"
                    : "The game is not running"}
              </T>
            </p>
            {phase === "starting" && <StartingLine />}
            {phase === "none" && (
              <p className={styles.idleText}>
                <T>This surface shows a Coldwave project: a folder with a game.toml.</T>
              </p>
            )}
            {phase === "stopped" && (
              <button type="button" className={styles.primary} onClick={() => void executeAction("studio.game.start")}>
                <T>Start the game</T>
              </button>
            )}
          </div>
        )
      )}
      {!stop && !unrun && !unopened && phase === "ready" && !picture && drawing && <FirstPictureLine />}
      {!stop &&
        !pause &&
        phase === "ready" &&
        card &&
        !painting &&
        (selection !== shut || answering) &&
        !changing &&
        also.length === 0 && <ThingCard spot={marked} frame={frameRef} stage={stageRef} />}
      {picture && phase === "ready" && !stop && (
        <>
          <PictureGrid stage={stageRef} pic={frameRef} />
          <PictureBodies stage={stageRef} pic={frameRef} />
          <CompareGhosts stage={stageRef} pic={frameRef} />
          <PictureCars stage={stageRef} pic={frameRef} />
          <PictureSolids stage={stageRef} pic={frameRef} />
          <PictureAxes stage={stageRef} pic={frameRef} onDrag={draggedOn} />
          <PictureRings stage={stageRef} pic={frameRef} onDrag={draggedOn} />
          <PictureSizes stage={stageRef} pic={frameRef} onDrag={draggedOn} />
          <PictureEye stage={stageRef} pic={frameRef} />
          <PixelCard stage={stageRef} pic={frameRef} />
          <PictureCamera stage={stageRef} pic={frameRef} />
          <PictureInterface stage={stageRef} pic={frameRef} />
          <SnapGuide stage={stageRef} pic={frameRef} />
          {/* The rulers count the 2D layers' units: over a 3D picture they would be false for all in it. */}
          {!beside && !solid && <Rulers stage={stageRef} pic={frameRef} picked={marked} />}
          {!beside && solid && <TopView stage={stageRef} pic={frameRef} />}
          {/* Each one's copy hides your game: its tools are put away until One game. */}
          {!eachCopy && <ToolStrip />}
          {!eachCopy && <Eye />}
          <RecordingTag />
          {comparing && !stop && <CompareTag />}
          {!stop && <TrialTag />}
          {painting && !comparing && <PaintTags />}
          {!beside && <ZoomCorner frame={frameRef} />}
        </>
      )}
      {stop && !held && !unopened && <StopCard stop={stop} over={picture !== null} />}
      {/* A held script's stop is shown in one place: the dock's Stopped panel, or, beside the files
          with that panel shut, this card. */}
      {!stop && pause && beside && !stoppedPanel && <PauseCard pause={pause} />}
      {!stop && !pause && phase === "ready" && <TestCard compact={beside} />}
      {!stop && !pause && phase === "ready" && <EditsLine />}
      {list && phase === "ready" && <ThingsList />}
      {shortcuts && <Shortcuts />}
    </div>
  );
  return stage;
}

/** Over a paused game these keys are the tools', even when the game binds them: it is not reading keys. */
const THING_KEYS: Record<string, string> = {
  KeyF: "studio.view.frame",
  // The frame's: Pick V, Move M, Turn T, Size S, Measure R, Why? W, Pan H.
  KeyV: "studio.tool.select",
  KeyM: "studio.tool.move",
  KeyT: "studio.tool.rotate",
  KeyS: "studio.tool.scale",
  KeyR: "studio.tool.measure",
  KeyW: "studio.tool.why",
  KeyH: "studio.tool.pan",
  // A 3D game's: Orbit O, the handles' axes L. Each does nothing where it means nothing.
  KeyO: "studio.tool.orbit",
  KeyL: "studio.axes.own",
  // The eye a 3D game is looked at from, as the frame's view menu numbers them.
  Digit5: "studio.eye.perspective",
  Digit7: "studio.eye.top",
  Digit1: "studio.eye.front",
  Digit3: "studio.eye.side",
  Digit0: "studio.eye.game",
  KeyG: "studio.thing.grab",
  // A picked tilemap: B paints it.
  KeyB: "studio.tiles.brush",
};

/** Over a paused 3D game with Move in hand: the letters of the picked thing's three arrows. */
const AXIS_KEYS: Record<string, "x" | "y" | "z"> = { KeyX: "x", KeyY: "y", KeyZ: "z" };

/** While a tilemap is painted the letters are the painter's tools. */
const PAINT_KEYS: Record<string, string> = {
  KeyB: "studio.tiles.brush",
  KeyE: "studio.tiles.erase",
  KeyG: "studio.tiles.fill",
  KeyU: "studio.tiles.rectangle",
  BracketLeft: "studio.tiles.smaller",
  BracketRight: "studio.tiles.larger",
};

/** The context menu stands this far from its thing, and is taken to be this wide. */
const MENU_GAP = 8;
const MENU_WIDTH = 220;

/**
 * The game docked beside the files, in the Code layout. A docked view stays in the page
 * while it is hidden, and the game is drawn in one place: only this layout draws it here.
 */
export function GameView() {
  const layout = useStudioLayout((s) => s.layout);
  return layout === "code" ? <GameSurface docked /> : null;
}

/** A thing's Rotation, in degrees anticlockwise; null when it has none. */
function turnOf(values: EngineComponentValues[]): number | null {
  const angle = values.find((c) => c.component === "Rotation")?.fields.find((f) => f.name === "angle")?.value;
  return angle?.kind === "number" || angle?.kind === "int" ? (angle.value ?? 0) : null;
}

/** The width the picture is fitted at in the stage, at a whole scale; null when not measured or not wanted. */
function useWholeFit(
  stage: RefObject<HTMLDivElement | null>,
  picture: { width: number; height: number } | null,
  wanted: boolean,
): number | null {
  // The width with the picture it was measured for: a new picture is measured afresh.
  const [fit, setFit] = useState<{ of: object; width: number } | null>(null);
  // Measured before the picture is first painted, so it never shows at another size first.
  useLayoutEffect(() => {
    const at = stage.current;
    if (!at || !picture || !wanted) return;
    const measure = () => {
      const style = getComputedStyle(at);
      const room = (side: "Left" | "Right" | "Top" | "Bottom") => parseFloat(style[`padding${side}`]) || 0;
      const width = at.clientWidth - room("Left") - room("Right");
      const height = at.clientHeight - room("Top") - room("Bottom");
      if (width <= 0 || height <= 0) return;
      setFit({
        of: picture,
        width: picture.width * wholeScale(Math.min(width / picture.width, height / picture.height)),
      });
    };
    measure();
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    watcher?.observe(at);
    return () => watcher?.disconnect();
  }, [stage, picture, wanted]);
  return wanted && fit && fit.of === picture ? fit.width : null;
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ Stage });
