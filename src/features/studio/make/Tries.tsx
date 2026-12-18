/**
 * The tries the stub answered, side by side as Gen frame 8 draws its candidates: each with its
 * letter, its connection and try, its seed, its frames as the cell cuts them, and how many of its
 * colours are the game's; the one picked outlined. Keep puts it into the game on trial, with its
 * source note: one step Undo takes away. Not these lets them go; nothing was written. Seen in the
 * game, each try is also a picture over the game's (`TriesSeen`).
 */
import { useEffect, useRef, useState } from "react";
import { useTx } from "@/platform/i18n";
import { onFilesStep, moveStep } from "../trial";
import { pixelsOf, coloursOf, inPalette } from "./palette";
import { dropTries, pickTry, useMake, type Try } from "./makeStore";
import { fileKindOf } from "./makeKinds";
import styles from "./Make.module.css";

export function Tries({ forWhat, onKeep }: { forWhat: string | null; onKeep: () => void }) {
  const tx = useTx();
  const made = useMake((s) => s.made) ?? [];
  const picked = useMake((s) => s.picked);
  const keeping = useMake((s) => s.keeping);
  const replayStep = useMake((s) => s.replay?.steps[0]);
  const step = replayStep?.step;
  const kept = useMake((s) => s.kept);
  const problem = useMake((s) => s.problem);
  const seen = useMake((s) => s.seen);
  const seeing = useMake((s) => s.seeing);
  const one = made.find((t) => t.n === picked) ?? null;
  // Undone, what was kept is out of the game again: the tries stand as they were.
  useEffect(() => onFilesStep(() => useMake.setState({ kept: null })), []);
  const count = made.length;
  const letter = one?.letter ?? "";
  return (
    <div className={styles.made} role="group" aria-label={tx("The tries")}>
      {replayStep && (
        <p className={styles.small}>
          {tx`Replaying step ${step}`} · {replayStep.path}
        </p>
      )}
      <div className={styles.madeHead}>
        {kept ? (
          <span role="status" className={styles.keptSaid}>
            {tx`${kept.letter} kept as ${kept.path}, on trial`}
          </span>
        ) : (
          <span className={styles.small}>
            {count === 1 ? tx("1 try · nothing kept yet") : tx`${count} tries · nothing kept yet`}
            {forWhat ? ` · ${tx`for ${forWhat}`}` : ""}
            {seeing ? ` · ${tx("drawing each in the game…")}` : seen ? ` · ${tx("each seen in the game")}` : ""}
          </span>
        )}
        <span className={styles.grow} />
        {kept ? (
          <button type="button" disabled={keeping || !!replayStep} onClick={() => void moveStep("undo")}>
            {tx("Undo")}
          </button>
        ) : (
          <>
            <button type="button" disabled={keeping} onClick={dropTries}>
              {tx("Not these")}
            </button>
            <button type="button" data-primary="" disabled={!one || keeping} onClick={onKeep}>
              {one ? tx`Keep ${letter}` : tx("Keep")}
            </button>
          </>
        )}
      </div>
      {problem && <p className={styles.note}>{problem}</p>}
      <div className={styles.cards} role="listbox" aria-label={tx("Tries, side by side")}>
        {made.map((t) => (
          <Card key={t.n} one={t} picked={t.n === picked} />
        ))}
      </div>
    </div>
  );
}

const EMPTY_COLOURS: string[] = [];

function Card({ one, picked }: { one: Try; picked: boolean }) {
  const tx = useTx();
  const kind = useMake((s) => fileKindOf(s.kind));
  const cell = useMake((s) => s.cell);
  const palette = useMake((s) => (s.replay ? (s.replay.steps[0]?.note.colours ?? EMPTY_COLOURS) : s.palette));
  const strip = useRef<HTMLDivElement>(null);
  const [facts, setFacts] = useState<{ frames: number; w: number; h: number; ours: number; of: number } | null>(null);
  useEffect(() => {
    let current = true;
    if (kind === "sound") return;
    void pixelsOf(one.file).then((pixels) => {
      if (!current || !pixels) return;
      const [cw, ch] = kind === "sheet" || kind === "tileset" ? cell : [pixels.w, pixels.h];
      const across = Math.max(1, Math.floor(pixels.w / cw));
      const down = Math.max(1, Math.floor(pixels.h / ch));
      const { ours, of } = inPalette(coloursOf(pixels.data).keys(), palette ?? []);
      setFacts({ frames: across * down, w: cw, h: ch, ours, of });
      const box = strip.current;
      if (!box) return;
      box.replaceChildren();
      const source = document.createElement("canvas");
      [source.width, source.height] = [pixels.w, pixels.h];
      source
        .getContext("2d")!
        .putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.w, pixels.h), 0, 0);
      for (let i = 0; i < Math.min(across * down, 8); i++) {
        const frame = document.createElement("canvas");
        [frame.width, frame.height] = [cw, ch];
        frame.getContext("2d")!.drawImage(source, (i % across) * cw, Math.floor(i / across) * ch, cw, ch, 0, 0, cw, ch);
        box.append(frame);
      }
    });
    return () => {
      current = false;
    };
  }, [one.file, kind, cell, palette]);
  const seed = one.seed;
  const n = one.n;
  const name = one.name;
  return (
    <div
      className={styles.card}
      role="option"
      aria-selected={picked}
      tabIndex={0}
      data-try={one.letter}
      onClick={() => void pickTry(one.n)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          void pickTry(one.n);
        }
      }}
    >
      <div className={styles.cardHead}>
        <b>{one.letter}</b>
        <span>{tx`stub · try ${n}`}</span>
        <span className={styles.grow} />
        <span className={styles.price}>{tx`seed ${seed}`}</span>
      </div>
      <div ref={strip} className={styles.strip} aria-hidden="true" />
      <ul className={styles.facts}>
        <li>{name}</li>
        {facts && (kind === "sheet" || kind === "tileset") && (
          <li>{tx`sliced: ${facts.frames} frames of ${facts.w} × ${facts.h}`}</li>
        )}
        {facts && kind === "picture" && <li>{tx`${facts.w} × ${facts.h}`}</li>}
        {facts && palette && <li>{tx`colours: ${facts.ours} of its ${facts.of} are the game's`}</li>}
        <li className={styles.price}>{one.cost}</li>
      </ul>
    </div>
  );
}
