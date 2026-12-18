/**
 * The Inspector in the Animation layout: the picked clip (rest frame 5). A head with the
 * clip's second frame, its name and the line of the project file that writes it; its values,
 * each written into that line when it is left (one step of Undo): the picture, a frame's
 * size, where the first frame starts, how many frames, how fast (the row's name is dragged
 * to change it), whether it loops, and what is sent at the end of one that does not; the
 * events its frames send; who plays it; and the line of the project file as it is written.
 */
import clsx from "clsx";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { showContextMenu, type MenuItem } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import { pickedClip, readClips, readPlayers, readPlays, useClips } from "./clipStore";
import { cellsOf, ENGINE_FPS, MOST_FPS, type ClipChange, type Play, type SheetClip } from "./clips";
import { projectFolder } from "./model";
import { Tick } from "./PartLook";
import { setOnion, setOnionShare, useOnion } from "./onion";
import { sheet as readSheet } from "./sheets";
import { useStudio } from "./store";
import own from "./Clips.module.css";
import styles from "./Studio.module.css";

/** A press of this many pixels along the Speed row is one frame a second. */
const SCRUB_PX = 6;

const set = (change: ClipChange) => executeAction("studio.clip.set", change);

export function ClipInspector() {
  const tx = useTx();
  const written = useClips((s) => s.written);
  const clip = useClips(pickedClip);
  const file = useClips((s) => s.file);
  const problem = useClips((s) => s.problem);
  const project = useStudio((s) => s.project);
  const info = useStudio((s) => s.info);
  // The project file is read when the layout shows and when the game is loaded again.
  useEffect(() => {
    void readClips().then(() => {
      void readPlays();
      void readPlayers();
    });
  }, [project, info]);
  if (!clip) {
    return (
      <div className={clsx(styles.inspector, own.card)} data-testid="studio-clip-card">
        <p className={own.rest}>
          {written === null
            ? tx`Reading ${file}…`
            : written.clips === null
              ? tx`${file} has no [clips] table: an animation's clips are declared there.`
              : written.clips.length === 0
                ? tx`The [clips] table of ${file} is empty.`
                : tx("Pick a clip in the list.")}
        </p>
      </div>
    );
  }
  return (
    <div className={clsx(styles.inspector, own.card)} data-testid="studio-clip-card" data-clip={clip.name}>
      <ClipHead clip={clip} file={file} />
      <Section name="clip" title={tx("Clip")}>
        <ClipRows clip={clip} />
      </Section>
      {problem && (
        <p className={own.problem} role="alert" data-testid="studio-clip-problem">
          {problem}
        </p>
      )}
      <Events clip={clip} />
      <OnionRow />
      <PlayedBy clip={clip} />
      <button
        type="button"
        className={own.toml}
        data-testid="studio-clip-toml"
        title={tx`Open ${`${file}:${clip.line}`} in Code`}
        onClick={() => void executeAction("studio.clip.openSource")}
      >
        <i>{`${file}:${clip.line}`}</i>
        {"\n"}
        {`${clip.name} = ${clip.text}`}
      </button>
    </div>
  );
}

/** The head: the clip's second frame as its picture has it, its name, and where it is written. */
function ClipHead({ clip, file }: { clip: SheetClip; file: string }) {
  const tx = useTx();
  const where = `${file}:${clip.line}`;
  const items: MenuItem[] = [
    { kind: "action", action: "studio.clip.openSource", label: tx("Show in Code") },
    { kind: "action", action: "studio.layout.animation", label: tx("Back to the game") },
  ];
  return (
    <div className={styles.head} data-testid="studio-clip-head">
      <span className={clsx(styles.headLook, own.glyph)} aria-hidden>
        <FrameGlyph clip={clip} />
      </span>
      <div className={styles.headWho}>
        <span className={styles.headName}>{clip.name}</span>
        <span className={own.at}>{tx`a clip · ${where}`}</span>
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

/** One frame of the clip at its own pixels, in the middle of the head's square: its second, or its only one. */
function FrameGlyph({ clip }: { clip: SheetClip }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const project = useStudio((s) => s.project);
  const cells = cellsOf(clip);
  const cell = cells[1] ?? cells[0];
  const key = cell ? `${cell.x},${cell.y},${cell.w},${cell.h}` : "";
  useEffect(() => {
    const pen = ref.current?.getContext("2d");
    if (!pen || !project) return;
    pen.clearRect(0, 0, 28, 28);
    if (!clip.image || !cell) return;
    let current = true;
    void readSheet(`${projectFolder(project)}/${clip.image}`).then((image) => {
      if (!current || !image) return;
      pen.imageSmoothingEnabled = false;
      const scale = Math.min(1, 26 / cell.w, 26 / cell.h);
      const [w, h] = [Math.round(cell.w * scale), Math.round(cell.h * scale)];
      pen.drawImage(image, cell.x, cell.y, cell.w, cell.h, Math.round((28 - w) / 2), Math.round((28 - h) / 2), w, h);
      if (ref.current) ref.current.dataset.drawn = "true";
    });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, clip.image, key]);
  return <canvas ref={ref} width={28} height={28} className={own.glyphPicture} data-testid="studio-clip-glyph" />;
}

/** A section's head: it folds the section, and says it in brief at its end. */
function Section({
  name,
  title,
  sum,
  children,
}: {
  name: string;
  title: string;
  sum?: ReactNode;
  children: ReactNode;
}) {
  const open = useClips((s) => s.open[name] ?? false);
  return (
    <div role="group" className={styles.part} aria-label={title}>
      <div className={styles.partHead}>
        <button
          type="button"
          className={styles.partFold}
          aria-expanded={open}
          onClick={() => void executeAction("studio.clip.section", { name, open: !open })}
        >
          <Icon name={open ? "cd" : "cr"} small className={styles.partChevron} />
          {title}
        </button>
        {sum !== undefined && <span className={styles.partSum}>{sum}</span>}
      </div>
      {open && children}
    </div>
  );
}

/** A row: what it is called, and its value. */
function Row({
  label,
  children,
  scrub,
}: {
  label: string;
  children: ReactNode;
  /** The row's name is dragged to change its number. */
  scrub?: {
    onPointerDown: (e: PointerEvent<HTMLSpanElement>) => void;
    onPointerMove: (e: PointerEvent<HTMLSpanElement>) => void;
    onPointerUp: (e: PointerEvent<HTMLSpanElement>) => void;
  };
}) {
  return (
    <div className={styles.kv} data-row={label}>
      <span className={clsx(styles.kvName, scrub && own.scrub)} {...scrub} onPointerCancel={scrub?.onPointerUp}>
        {label}
      </span>
      <span className={styles.kvValue}>{children}</span>
      <span />
    </div>
  );
}

/** What is typed into a box, kept only while the file still writes what it was typed over. */
function useTyped(over: string): [string | null, (text: string | null) => void] {
  const [typed, setTyped] = useState<{ over: string; text: string } | null>(null);
  return [typed && typed.over === over ? typed.text : null, (text) => setTyped(text === null ? null : { over, text })];
}

/**
 * A number in its box, with the letter that names it: typed, and written when it is left or
 * Enter is pressed; Escape puts back what the file has. `shown` stands in while it is dragged.
 */
function Num({
  lead,
  label,
  value,
  rest,
  shown,
  onSet,
}: {
  lead?: string;
  label: string;
  /** What the line writes; null when it writes none. */
  value: number | null;
  /** What holds when the line writes none, shown quietly. */
  rest?: number;
  shown?: number | null;
  onSet: (value: number) => void;
}) {
  const said = value === null ? "" : String(value);
  const [typed, setTyped] = useTyped(said);
  const leave = () => {
    if (typed === null) return;
    const next = typed.trim() === "" ? NaN : Number(typed);
    setTyped(null);
    if (Number.isFinite(next) && next !== value) onSet(next);
  };
  return (
    <span className={styles.num}>
      {/* With no letter the lead stays, empty: the number stands where the frame's does. */}
      <i className={own.lead}>{lead}</i>
      <input
        className={styles.numInput}
        aria-label={label}
        inputMode="decimal"
        spellCheck={false}
        value={shown != null ? String(shown) : (typed ?? said)}
        placeholder={rest === undefined ? undefined : String(rest)}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={leave}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.stopPropagation();
            setTyped(null);
          }
        }}
      />
    </span>
  );
}

/** Text in a number's box, between quotes as the file writes it: an event's name. */
function Named({
  label,
  value,
  none,
  onSet,
}: {
  label: string;
  value: string;
  none: string;
  onSet: (v: string) => void;
}) {
  const [typed, setTyped] = useTyped(value);
  const leave = () => {
    if (typed === null) return;
    const next = typed.trim().replace(/^"(.*)"$/, "$1");
    setTyped(null);
    if (next !== value) onSet(next);
  };
  return (
    <span className={styles.num}>
      <i className={own.lead} />
      <input
        className={styles.numInput}
        aria-label={label}
        spellCheck={false}
        value={typed ?? (value ? `"${value}"` : "")}
        placeholder={none}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={leave}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.stopPropagation();
            setTyped(null);
          }
        }}
      />
    </span>
  );
}

function ClipRows({ clip }: { clip: SheetClip }) {
  const tx = useTx();
  const [w, h] = clip.frame ?? [null, null];
  const [x, y] = clip.at ?? [null, null];
  const fps = clip.fps ?? ENGINE_FPS;
  // The Speed row's name is dragged: the number follows, and is written when the drag ends.
  const drag = useRef<{ x: number; from: number } | null>(null);
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const scrub = {
    onPointerDown: (e: PointerEvent<HTMLSpanElement>) => {
      if (e.button !== 0) return;
      drag.current = { x: e.clientX, from: Math.round(fps) };
      e.currentTarget.setPointerCapture(e.pointerId);
      e.preventDefault();
    },
    onPointerMove: (e: PointerEvent<HTMLSpanElement>) => {
      const from = drag.current;
      if (!from) return;
      const next = Math.max(1, Math.min(MOST_FPS, from.from + Math.round((e.clientX - from.x) / SCRUB_PX)));
      setScrubbed(next === from.from ? null : next);
    },
    onPointerUp: (e: PointerEvent<HTMLSpanElement>) => {
      if (!drag.current) return;
      drag.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      const to = scrubbed;
      setScrubbed(null);
      if (to !== null && to !== clip.fps) void set({ set: "fps", value: to });
    },
  };
  return (
    <div className={own.body}>
      <Row label={tx("Image")}>
        {clip.image ? (
          <button
            type="button"
            className={own.link}
            title={tx`Show ${clip.image} in the assets`}
            onClick={() => void executeAction("studio.clip.image")}
          >
            {clip.image}
          </button>
        ) : (
          <span className={own.quiet}>{tx("the sprite's own picture")}</span>
        )}
      </Row>
      <Row label={tx("Frame")}>
        <Num
          lead="W"
          label={tx("Frame width")}
          value={w}
          onSet={(v) => void set({ set: "frame", value: [v, h ?? v] })}
        />
        <Num
          lead="H"
          label={tx("Frame height")}
          value={h}
          onSet={(v) => void set({ set: "frame", value: [w ?? v, v] })}
        />
      </Row>
      <Row label={tx("Starts at")}>
        <Num
          lead="X"
          label={tx("Starts at X")}
          value={x}
          rest={0}
          onSet={(v) => void set({ set: "at", value: [v, y ?? 0] })}
        />
        <Num
          lead="Y"
          label={tx("Starts at Y")}
          value={y}
          rest={0}
          onSet={(v) => void set({ set: "at", value: [x ?? 0, v] })}
        />
      </Row>
      <Row label={tx("Count")}>
        <Num label={tx("Count")} value={clip.count} onSet={(v) => void set({ set: "count", value: v })} />
      </Row>
      <Row label={tx("Speed")} scrub={scrub}>
        <Num
          lead="fps"
          label={tx("Speed, frames a second")}
          value={clip.fps}
          rest={ENGINE_FPS}
          shown={scrubbed}
          onSet={(v) => void set({ set: "fps", value: v })}
        />
      </Row>
      <Row label={tx("Loop")}>
        <span className={own.loop}>
          <Tick
            label={tx("Loop")}
            value={{ kind: "bool", value: clip.loop }}
            set={(on) => void set({ set: "loop", value: on })}
          />
        </span>
      </Row>
      {!clip.loop && (
        <Row label={tx("At the end")}>
          <Named
            label={tx("The event sent at the end")}
            value={clip.end ?? ""}
            none={tx("no event")}
            onSet={(v) => void set({ set: "end", value: v })}
          />
        </Row>
      )}
    </div>
  );
}

/**
 * The onion skin (make frame 4's last row of the clip): the frame before drawn faintly behind the
 * thing in the picture, and how strongly. The editor's own, not the project file's.
 */
function OnionRow() {
  const tx = useTx();
  const onion = useOnion();
  return (
    <div className={own.body} data-testid="studio-clip-onion">
      <Row label={tx("Onion")}>
        <span className={own.loop}>
          <Tick label={tx("The frame before, drawn behind")} value={{ kind: "bool", value: onion.on }} set={setOnion} />
          <span className={clsx(own.quiet, own.onionWords)}>{tx("the frame before")}</span>
        </span>
        <Num lead="%" label={tx("How strongly the frame before is drawn")} value={onion.share} onSet={setOnionShare} />
      </Row>
    </div>
  );
}

/** The events the clip's frames send, a row a frame: the name is changed in place, and emptied to take it away. */
function Events({ clip }: { clip: SheetClip }) {
  const tx = useTx();
  const count = clip.events.length;
  const sum =
    count === 0 ? tx("none") : clip.loop ? tx`${count} a loop` : count === 1 ? tx("1 event") : tx`${count} events`;
  return (
    <Section name="events" title={tx("Events")} sum={sum}>
      <div className={own.body}>
        {clip.events.map((event) => (
          <Row key={event.frame} label={tx`Frame ${event.frame}`}>
            <Named
              label={tx`The event frame ${event.frame} sends`}
              value={event.name}
              none={tx("no event")}
              onSet={(v) => void set({ set: "event", frame: event.frame, value: v })}
            />
          </Row>
        ))}
      </div>
    </Section>
  );
}

/** Who plays the clip: the things a scene declares with it or that play it now, and the lines of scripts that set it. */
function PlayedBy({ clip }: { clip: SheetClip }) {
  const tx = useTx();
  const plays = useClips((s) => s.plays?.[clip.name] ?? null);
  const problem = useClips((s) => s.playsProblem);
  const players = useClips((s) => s.players);
  const now = (players ?? []).filter((p) => p.clip === clip.name).map((p) => p.name ?? p.id);
  const declared = (plays ?? []).filter((p): p is Play & { thing: string } => p.thing !== null);
  const things = [...new Set([...declared.map((p) => p.thing), ...now])];
  const lines = (plays ?? []).filter((p) => p.thing === null);
  const sum =
    plays === null
      ? problem
        ? tx("the engine did not say")
        : tx("asking the engine…")
      : [things.join(", "), ...lines.map((p) => `${p.file}:${p.line}`)].filter(Boolean).join(" · ") ||
        tx("nothing plays it");
  return (
    <Section name="plays" title={tx("Played by")} sum={sum}>
      <div className={own.body} data-testid="studio-clip-plays">
        {plays === null && <p className={styles.partEmpty}>{problem ?? tx("Asking the engine…")}</p>}
        {plays !== null && things.length === 0 && lines.length === 0 && (
          <p className={styles.partEmpty}>{tx("No scene declares a thing with this clip, and no script sets it.")}</p>
        )}
        {things.map((thing) => {
          const at = declared.find((p) => p.thing === thing);
          const playing = now.includes(thing);
          return (
            <div className={styles.kv} key={thing} data-plays={thing}>
              <span className={styles.kvName}>{playing ? tx("Plays it now") : tx("Starts with it")}</span>
              <span className={styles.kvValue}>
                <button
                  type="button"
                  className={own.link}
                  title={tx`Pick ${thing} in the game`}
                  onClick={() => void executeAction("studio.clip.player", { name: thing })}
                >
                  {thing}
                </button>
                {at && <Place file={at.file} line={at.line} />}
              </span>
              <span />
            </div>
          );
        })}
        {lines.map((p) => (
          <div className={styles.kv} key={`${p.file}:${p.line}`} data-plays={`${p.file}:${p.line}`}>
            <span className={styles.kvName}>{tx("Set by")}</span>
            <span className={styles.kvValue}>
              <Place file={p.file} line={p.line} />
            </span>
            <span />
          </div>
        ))}
      </div>
    </Section>
  );
}

/** A line of a file of the game, opened in Code when pressed. */
function Place({ file, line }: { file: string; line: number }) {
  const tx = useTx();
  const where = `${file}:${line}`;
  return (
    <button
      type="button"
      className={own.link}
      title={tx`Open ${where} in Code`}
      onClick={() => void executeAction("studio.why.open", { file, line })}
    >
      {where}
    </button>
  );
}
