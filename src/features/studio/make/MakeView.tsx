/**
 * Assets › Make (Gen frames 7 and 8), with the editor's own stub only: what a game needs, by kind
 * with how many of each it has; the ask (for what is picked, in the person's words, like a
 * picture of the game's own, in a cell, with frames, in the game's own colours, how many tries);
 * the connections that make that kind with their price lines; the press, and the tries that come
 * back side by side, each with its frames and how many of its colours are the game's; and Keep,
 * which puts the picked try into the game on trial with its source note. With no connection for
 * the kind (a release build has none), Make is the ways to make it by hand (Gen frame 13): choose
 * or drop a file, draw it here, record a sound; with one, those ways sit under the connections.
 */
import { useEffect, useId, useMemo } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "../Icon";
import { ImagePreview } from "../InspectorField";
import { useSources } from "../notes";
import { StepDetail } from "./StepDetail";
import { useLibrary } from "../library";
import { projectFolder } from "../model";
import { useStudio } from "../store";
import { MAKE_KINDS, askTries, dropTries, keepTry, makersOf, readConnections, useMake } from "./makeStore";
import { gamePalette } from "./palette";
import { Tries } from "./Tries";
import { HandPane, HandWays, dropOnMake } from "./ByHand";
import { useHand } from "./handStore";
import { countKinds, kindRow } from "./makeKinds";
import styles from "./Make.module.css";
import { thingById } from "../thingIndex";

const PICTURES = new Set(["picture", "sheet", "tileset"]);

export function MakeView() {
  const tx = useTx();
  const { kind, words, tries, by, connections, problem, like, cell, frames, palette, made, asking } = useMake();
  const file = useLibrary((s) => s.picked);
  useEffect(() => {
    const state = useMake.getState();
    if (state.kept && file !== state.kept.path && !state.keeping && !state.replay) dropTries();
  }, [file]);
  const note = useSources((s) => (file ? s.notes[file]?.note : null));
  const stepPicked = !!note?.chain && typeof note.step === "number";
  const kinds = useLibrary((s) => s.kinds);
  const files = useLibrary((s) => s.files);
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const picked = useStudio((s) => thingById(s.entities, s.selection)?.name ?? null);
  const wordsId = useId();
  const triesId = useId();
  const likeId = useId();
  const framesId = useId();
  useEffect(() => {
    void readConnections();
  }, []);
  const handOpen = useHand((s) => !!s.came || !!s.drawing);
  const pictures = useMemo(
    () => (files ?? []).filter((f) => PICTURES.has(kinds[f.path] ?? "")).map((f) => f.path),
    [files, kinds],
  );
  // The game's own colours, read from its pictures each time they change.
  useEffect(() => {
    if (!project) return;
    let current = true;
    const root = projectFolder(project);
    void gamePalette(pictures.map((p) => `${root}/${p}`)).then((got) => current && useMake.setState({ palette: got }));
    return () => {
      current = false;
    };
  }, [project, pictures]);
  const counts = useMemo(() => countKinds(files ?? [], kinds), [files, kinds]);
  const makers = makersOf(connections ?? [], kind);
  const chosen = makers.find((c) => c.id === by) ?? makers[0] ?? null;
  const plural = MAKE_KINDS.find(([k]) => k === kind)?.[2] ?? "";
  const ready = !!chosen && !!words.trim() && !asking;
  const sized = kind === "sheet" || kind === "tileset";
  const colours = palette?.length ?? 0;
  return (
    <div
      className={styles.make}
      data-testid="studio-make"
      data-made={made ? "" : undefined}
      data-step={stepPicked && !made ? "" : undefined}
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => !made && dropOnMake(e)}
    >
      {(!stepPicked || made) && (
        <div className={styles.kinds} role="listbox" aria-label={tx("What a game needs")}>
          <p className={styles.small}>{tx("What a game needs")}</p>
          {MAKE_KINDS.map(([k, name]) => {
            const n = counts[k] ?? 0;
            return (
              <button
                key={k}
                type="button"
                role="option"
                aria-selected={kind === k}
                className={styles.kind}
                disabled={asking || useMake.getState().keeping || !!useMake.getState().replay}
                onClick={() => void executeAction("studio.make.open", { kind: k })}
              >
                <Icon name={kindRow(k).icon} small />
                <span>{tx(name)}</span>
                {kindRow(k).file === null ? (
                  <span className={styles.n} data-none="" title={tx("This engine has no pose or style files yet.")} />
                ) : (
                  <span className={styles.n} data-none={n === 0 || undefined}>
                    {n === 0 ? tx("none yet") : n}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {made ? (
        <Tries forWhat={picked} onKeep={() => void keepTry(picked)} />
      ) : stepPicked ? (
        <StepDetail />
      ) : handOpen || makers.length === 0 ? (
        <HandPane />
      ) : (
        <>
          <div className={styles.ask} role="group" aria-label={tx("The ask")}>
            <div className={styles.kv}>
              <span>{tx("For")}</span>
              <span data-quiet={!picked || undefined}>
                {picked
                  ? tx`${picked}, picked in the game`
                  : selection
                    ? tx("the thing picked in the game")
                    : tx("nothing picked: a new file")}
              </span>
            </div>
            <label htmlFor={wordsId} className={styles.hidden}>
              {tx("What to make, in your words")}
            </label>
            <textarea
              id={wordsId}
              className={styles.words}
              rows={2}
              placeholder={tx("Say what it should be: a spiky snail that spits, side view, a slow walk")}
              value={words}
              onChange={(e) => useMake.setState({ words: e.target.value })}
            />
            <div className={styles.kv}>
              <label htmlFor={likeId}>{tx("Like")}</label>
              <span className={styles.row}>
                <select
                  id={likeId}
                  value={like ?? ""}
                  onChange={(e) => useMake.setState({ like: e.target.value || null })}
                >
                  <option value="">{tx("nothing shown")}</option>
                  {pictures.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                {like && <ImagePreview name={like} className={styles.likeThumb} testId="make-like-thumb" />}
                <span data-quiet="">{like ? tx("a picture of the game's own") : ""}</span>
              </span>
            </div>
            {sized && (
              <div className={styles.kv}>
                <span>{tx("Cell")}</span>
                <span className={styles.row}>
                  <input
                    aria-label={tx("Cell width")}
                    type="number"
                    min={1}
                    className={styles.num}
                    value={cell[0]}
                    onChange={(e) => useMake.setState({ cell: [Math.max(1, Number(e.target.value) || 1), cell[1]] })}
                  />
                  <span data-quiet="">×</span>
                  <input
                    aria-label={tx("Cell height")}
                    type="number"
                    min={1}
                    className={styles.num}
                    value={cell[1]}
                    onChange={(e) => useMake.setState({ cell: [cell[0], Math.max(1, Number(e.target.value) || 1)] })}
                  />
                </span>
              </div>
            )}
            {kind === "sheet" && (
              <div className={styles.kv}>
                <label htmlFor={framesId}>{tx("Frames")}</label>
                <input
                  id={framesId}
                  className={styles.line}
                  placeholder={tx("walk 4, spit 2")}
                  value={frames}
                  onChange={(e) => useMake.setState({ frames: e.target.value })}
                />
              </div>
            )}
            {PICTURES.has(kind) && (
              <div className={styles.kv}>
                <span>{tx("Colours")}</span>
                <span className={styles.row} data-testid="make-colours">
                  <span className={styles.swatches}>
                    {(palette ?? []).slice(0, 16).map((c) => (
                      <i key={c} style={{ background: c }} title={c} />
                    ))}
                  </span>
                  <span data-quiet="">{palette === null ? tx("reading…") : tx`the game's ${colours}`}</span>
                </span>
              </div>
            )}
          </div>
          <div className={styles.by} role="group" aria-label={tx("Made by")}>
            <p className={styles.small}>{tx`Made by · connections that make ${plural}`}</p>
            {problem && <p className={styles.note}>{problem}</p>}
            {makers.map((c) => (
              <label key={c.id} className={styles.maker} data-chosen={c === chosen || undefined}>
                <input
                  type="radio"
                  name="maker"
                  checked={c === chosen}
                  onChange={() => useMake.setState({ by: c.id })}
                />
                <span className={styles.makerName}>
                  <b>{c.name}</b>
                  <small>{tx(c.reaches)}</small>
                </span>
                <span className={styles.price}>{c.costs}</span>
              </label>
            ))}
            <div className={styles.tries}>
              <label htmlFor={triesId}>{tx("Tries")}</label>
              <input
                id={triesId}
                type="number"
                min={1}
                max={4}
                value={tries}
                onChange={(e) => useMake.setState({ tries: Math.max(1, Math.min(4, Number(e.target.value) || 1)) })}
              />
              {chosen && <span className={styles.price}>{tx`${tries} tries · ${chosen.costs}`}</span>}
            </div>
            <div className={styles.go}>
              <button type="button" disabled={!ready} onClick={() => void askTries()}>
                {asking ? tx("Making…") : tries === 1 ? tx("Make 1 try") : tx`Make ${tries} tries`}
              </button>
              <span className={styles.small}>{tx("nothing is made or spent until you press")}</span>
            </div>
            <HandWays quiet />
          </div>
        </>
      )}
    </div>
  );
}
