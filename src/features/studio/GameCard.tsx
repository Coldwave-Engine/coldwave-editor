/**
 * The Inspector with nothing picked: the game itself (rest frame 4). A head with the game's
 * picture, its name and what its project file holds; its `[tuning]` numbers as they run
 * (GameTuning.tsx); then the game's other tables folded, each saying itself
 * in brief: the window and the input as the engine answers them, the physics, the clips and
 * the interface as the project file writes them. A table the game does not have is not drawn.
 */
import clsx from "clsx";
import { FusionScripts } from "./FusionRoute";
import { useEffect, useRef } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { showContextMenu, type MenuItem } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import { onShown, shownCanvas } from "./frames";
import { SoundTable } from "./GameSound";
import { LodsTable, PosesTable } from "./GameLods";
import { Says, SectionHead, useProjectFile } from "./GameSection";
import { Tuning } from "./GameTuning";
import { closeWhyTuning, readGame, readTables, useGame, type Clip, type GameSaid, type GameTables } from "./gameSaid";
import { useSameData } from "./settled";
import { useStudio } from "./store";
import { refreshTuning, sameValues, useTuning } from "./tuning";
import own from "./GameCard.module.css";
import styles from "./Studio.module.css";

/** The game is read again at most this often while it plays. */
const READ_MS = 400;
export function GameCard() {
  // What the game says, without the step it was read at: the card is drawn again when what it
  // shows changes, not with every read while the game plays.
  const said = useGame(useSameData((s) => (s.said ? { ...s.said, step: 0 } : null)));
  const problem = useGame((s) => s.problem);
  const tables = useGame((s) => s.tables);
  const tuning = useTuning((s) => s.values);
  const info = useStudio((s) => s.info);
  const project = useStudio((s) => s.project);
  const last = useRef(0);
  // Read when it shows and as the game steps: at once when a read is due, else a moment later.
  // The steps are followed outside the card's drawing: a step draws nothing here.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const due = () => {
      clearTimeout(timer);
      const wait = Math.max(0, last.current + READ_MS - Date.now());
      timer = setTimeout(() => {
        last.current = Date.now();
        // A number set since (by an agent, by a script's own hand) is read again through the door.
        void readGame().then(() => {
          const now = useGame.getState().said?.tuning;
          if (now && !sameValues(now)) void refreshTuning();
        });
      }, wait);
    };
    due();
    const off = useStudio.subscribe((now, was) => {
      if (now.step !== was.step || now.info !== was.info) due();
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);
  // The project file is read when the game is loaded, and again when it is loaded again.
  useEffect(() => {
    if (project) void readTables(project);
  }, [project, info]);
  useEffect(() => closeWhyTuning, []);
  return (
    <div className={clsx(styles.inspector, own.card)} data-testid="studio-game-card">
      <GameHead said={said} />
      {problem && !said && (
        <p className={own.problem} role="alert">
          {problem}
        </p>
      )}
      {said && tuning && <Tuning tuning={tuning} />}
      {said && <Tables said={said} tables={tables} />}
      <FusionScripts />
    </div>
  );
}

/** The head: the game's picture as it stands, its name, and what its project file holds. */
function GameHead({ said }: { said: GameSaid | null }) {
  const tx = useTx();
  const name = useProject((s) => s.project?.name);
  const file = useProjectFile();
  const scenes = said?.scenes.length ?? 0;
  const scripts = said?.scripts.length ?? 0;
  const holds = said
    ? [
        file,
        scenes === 1 ? tx("1 scene") : tx`${scenes} scenes`,
        scripts === 1 ? tx("1 script") : tx`${scripts} scripts`,
      ].join(" · ")
    : file;
  const items: MenuItem[] = [
    { kind: "action", action: "studio.export.projectFile", label: tx("Show in Code") },
    { kind: "action", action: "studio.shortcuts" },
  ];
  return (
    <div className={styles.head} data-testid="studio-game-head">
      <span className={styles.headLook} aria-hidden>
        <GamePicture />
      </span>
      <div className={styles.headWho}>
        <span className={styles.headName}>{name}</span>
        <span className={own.holds}>{holds}</span>
      </div>
      <button
        type="button"
        className={styles.headMore}
        aria-label={tx("More")}
        aria-haspopup="menu"
        onClick={(e) => {
          const at = e.currentTarget.getBoundingClientRect();
          showContextMenu({ x: at.left, y: at.bottom + 4 }, items);
        }}
      >
        <Icon name="more" />
      </button>
    </div>
  );
}

/** The game's picture as it stands now, small: it fills the head's square from its middle. */
function GamePicture() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const draw = () => {
      const from = shownCanvas();
      const pen = ref.current?.getContext("2d");
      if (!from || !pen || !ref.current || !from.width || !from.height) return;
      const side = Math.min(from.width, from.height);
      pen.imageSmoothingEnabled = false;
      pen.clearRect(0, 0, ref.current.width, ref.current.height);
      pen.drawImage(
        from,
        (from.width - side) / 2,
        (from.height - side) / 2,
        side,
        side,
        0,
        0,
        ref.current.width,
        ref.current.height,
      );
      ref.current.dataset.drawn = "true";
    };
    draw();
    return onShown(draw);
  }, []);
  return <canvas ref={ref} className={own.picture} width={56} height={56} data-testid="studio-game-picture" />;
}

/** A clip, as the frame's list of clips says one: how many frames, how fast, and whether it plays once; it opens the Animation layout on it. */
function ClipRow({ clip }: { clip: Clip }) {
  const tx = useTx();
  const file = useProjectFile();
  const { count, fps, name } = clip;
  const where = `${file}:${clip.line}`;
  const says = [
    count === null ? null : count === 1 ? tx("1 frame") : tx`${count} frames`,
    fps === null ? null : `${fps}/s`,
    clip.loop ? null : tx("once"),
  ].filter(Boolean);
  return (
    <div className={styles.kv} data-clip={clip.name}>
      <span className={own.name}>{clip.name}</span>
      <button
        type="button"
        className={own.clip}
        title={tx`Show ${name} in the Animation layout`}
        onClick={() => void executeAction("studio.layout.animation", { clip: name })}
      >
        {says.length ? says.join(" · ") : where}
      </button>
      <span />
    </div>
  );
}

/** The game's other tables, folded at rest: each says itself in brief, and opens on what it holds. */
function Tables({ said, tables }: { said: GameSaid; tables: GameTables | null }) {
  const tx = useTx();
  const open = useGame((s) => s.open);
  const size = said.width !== null && said.height !== null ? `${said.width} × ${said.height}` : null;
  const players = said.players === 1 ? tx("1 player") : tx`${said.players} players`;
  const physics = tables?.physics ?? null;
  const gravity = physics?.gravity ? tx`gravity ${physics.gravity}` : null;
  const substeps = physics?.substeps
    ? physics.substeps === "1"
      ? tx("1 substep")
      : tx`${physics.substeps} substeps`
    : null;
  const clips = tables?.clips ?? null;
  const images = clips ? [...new Set(clips.map((c) => c.image))] : [];
  const sheet = images.length === 1 && images[0] ? images[0] : null;
  const clipCount = clips?.length ?? 0;
  const ui = tables?.ui ?? null;
  // The colour the node with the focus is outlined in, as a colour and not as the file's number
  // ("focus 0xfbe6b8" in the head).
  const ring = ui?.focus && /^(0x|#)?[0-9a-f]{6}$/i.test(ui.focus) ? `#${ui.focus.slice(-6).toLowerCase()}` : null;
  const focus = ui?.focus ? tx("a focus ring") : null;
  return (
    <>
      {size && (
        <div role="group" className={styles.part} aria-label={tx("Window")}>
          <SectionHead
            name="window"
            title={tx("Window")}
            sum={[size, said.filter].filter(Boolean).join(" · ")}
            at={tables?.lines.window}
          />
          {open.window && (
            <div className={styles.partBody}>
              <Says label={tx("Size")}>{size}</Says>
              {said.filter && <Says label={tx("Filter")}>{said.filter}</Says>}
            </div>
          )}
        </div>
      )}
      <div role="group" className={styles.part} aria-label={tx("Input")}>
        <SectionHead
          name="input"
          title={tx("Input")}
          sum={[said.actions.length ? said.actions.join(", ") : tx("No actions"), players].join(" · ")}
          at={tables?.lines.input}
        />
        {open.input && (
          <div className={styles.partBody}>
            <Says label={tx("Actions")}>{said.actions.length ? said.actions.join(", ") : tx("none")}</Says>
            <Says label={tx("Players")}>{said.players}</Says>
          </div>
        )}
      </div>
      {tables?.sound && <SoundTable sound={tables.sound} at={tables.lines.sound} />}
      {tables?.lods && <LodsTable lods={tables.lods} at={tables.lines.lods} />}
      {tables?.poses && <PosesTable poses={tables.poses} at={tables.lines.poses} />}
      {physics && (
        <div role="group" className={styles.part} aria-label={tx("Physics")}>
          <SectionHead
            name="physics"
            title={tx("Physics")}
            sum={[gravity, substeps].filter(Boolean).join(" · ") || tx("as the engine sets it")}
            at={tables?.lines.physics}
          />
          {open.physics && (
            <div className={styles.partBody}>
              <Says label={tx("Gravity")}>{physics.gravity ?? tx("as the engine sets it")}</Says>
              <Says label={tx("Substeps")}>{physics.substeps ?? tx("as the engine sets it")}</Says>
            </div>
          )}
        </div>
      )}
      {clips && (
        <div role="group" className={styles.part} aria-label={tx("Clips")}>
          <SectionHead
            name="clips"
            title={tx("Clips")}
            sum={sheet ? tx`${clipCount} on ${sheet}` : String(clipCount)}
            at={tables?.lines.clips}
          />
          {open.clips && (
            <div className={styles.partBody}>
              {clips.length === 0 && <p className={styles.partEmpty}>{tx("No clips yet")}</p>}
              {clips.map((clip) => (
                <ClipRow key={clip.name} clip={clip} />
              ))}
            </div>
          )}
        </div>
      )}
      {ui && (
        <div role="group" className={styles.part} aria-label={tx("Interface")}>
          <SectionHead
            name="ui"
            title={tx("Interface")}
            sum={[ui.actions.join(", "), focus].filter(Boolean).join(" · ") || tx("as the engine sets it")}
            at={tables?.lines.ui}
          />
          {open.ui && (
            <div className={styles.partBody}>
              <Says label={tx("Actions")}>{ui.actions.length ? ui.actions.join(", ") : tx("none")}</Says>
              {ui.focus && (
                <Says label={tx("Focus ring")}>
                  {ring ? (
                    <span className={own.ring} data-testid="studio-focus-ring">
                      <span className={styles.headColor} style={{ background: ring }} aria-hidden />
                      {ring}
                    </span>
                  ) : (
                    ui.focus
                  )}
                </Says>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
