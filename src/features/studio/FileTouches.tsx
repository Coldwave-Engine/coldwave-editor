/**
 * Under Code's files: what the file in front touches, as code frame 1 draws it in place of a
 * symbol outline. For a script: what it reads (the player's actions with their keys, the
 * tuning numbers with what they are now, the parts' fields), what it writes, the sounds it
 * plays and what it keeps in `state`; for a scene, its things. Each row says where it is
 * written and goes there at a press. All of it is read from the text as it stands in the
 * editor (touches.ts); the keys and the numbers are the engine's. Which things a script runs
 * for is not said: the engine does not say.
 */
import { create } from "zustand";
import clsx from "clsx";
import { useMemo, type ReactNode } from "react";
import { useTx } from "@/platform/i18n";
import { Icon, type IconName } from "@/ui/kit/Icon";
import { editorService } from "@/workbench/contributions";
import kit from "@/ui/kit/Kit.module.css";
import own from "./FileTouches.module.css";
import { useFrontFile } from "./frontFile";
import { Chevron } from "./KindTree";
import { projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";
import styles from "./Surface.module.css";
import { touchesOf, type Touch } from "./touches";
import { useTuning } from "./tuning";

/** Which groups are shut: kept here so the pane is the same when the column is flown out. */
const useShut = create<{ shut: ReadonlySet<string> }>(() => ({ shut: new Set() }));

/** A number as the engine has it, without a tail of noughts. */
const numberText = (value: number) => String(Number(value.toFixed(4)));

export function FileTouches() {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const keyLines = useStudio((s) => s.keyLines);
  const tuned = useTuning((s) => s.values);
  const shut = useShut((s) => s.shut);
  const front = useFrontFile();
  const root = project ? projectFolder(project) : null;
  const path = front && root ? relativeTo(root, front.path) : null;
  const touches = useMemo(() => (path && front ? touchesOf(path, front.text) : null), [path, front]);
  // The project file is a text of settings, not a scene: nothing to list of it.
  if (!front || !path || !project || !touches || front.path === project) return null;
  const name = path.replace(/^.*\//, "");
  const goTo = (line: number) =>
    void editorService().openFile(front.path, { focus: true, selection: { line: line - 1, col: 0 } });
  const toggle = (id: string) => {
    const next = new Set(shut);
    if (!next.delete(id)) next.add(id);
    useShut.setState({ shut: next });
  };
  const row = (group: string, touch: Touch, mark: IconName, label: string, right: ReactNode, deep = true) => (
    <button
      key={`${group}:${touch.name}`}
      type="button"
      role="option"
      aria-selected={false}
      className={clsx(styles.thing, own.row, deep && own.deep)}
      title={tx`${name}, line ${touch.line}`}
      data-touch={`${group}:${touch.name}`}
      onClick={() => goTo(touch.line)}
    >
      <span className={styles.chevronSpace} data-opener-room="" />
      <Icon name={mark} small className={styles.rowIcon} />
      <span className={styles.groupName}>{label}</span>
      <span className={own.right}>{right}</span>
    </button>
  );
  const group = (id: string, label: string, mark: IconName, count: number, rows: ReactNode) =>
    count === 0 ? null : (
      <>
        <button
          key={id}
          type="button"
          role="option"
          aria-selected={false}
          aria-expanded={!shut.has(id)}
          data-group={id}
          className={clsx(styles.thing, own.row)}
          onClick={() => toggle(id)}
        >
          <Chevron open={!shut.has(id)} />
          <Icon name={mark} small className={styles.rowIcon} />
          <span className={styles.groupName}>{label}</span>
          <span className={own.right}>{count}</span>
        </button>
        {!shut.has(id) && rows}
      </>
    );
  const at = (touch: Touch) => `:${touch.line}`;
  const lines = touches.lines === 1 ? tx("1 line") : tx`${touches.lines} lines`;
  return (
    <div className={own.pane} role="region" aria-label={tx`What ${name} touches`} data-testid="studio-touches">
      <div className={kit.head}>
        <span className={clsx(kit.title, own.name)}>{name}</span>
        {touches.kind === "scene" && (
          <span className={own.about}>
            {touches.things.length === 1 ? tx("1 thing") : tx`${touches.things.length} things`}
          </span>
        )}
        <span className={kit.grow} />
        <span className={clsx(kit.count, own.lines)}>{lines}</span>
      </div>
      <div className={clsx(styles.listDocked, own.list)} role="listbox" aria-label={tx`What ${name} touches`}>
        {touches.kind === "scene" ? (
          touches.things.length === 0 ? (
            <p className={own.none}>{tx("No thing is written in this file.")}</p>
          ) : (
            touches.things.map((thing) => row("things", thing, "thing", thing.name, at(thing), false))
          )
        ) : (
          <>
            {group(
              "reads",
              tx("Reads"),
              "eye",
              touches.actions.length + touches.tuning.length + touches.reads.length,
              <>
                {touches.actions.map((action) => {
                  // The keys of the first player, as the game's key map has them.
                  const keys = keyLines.find((k) => k.action === action.name && k.player === 0 && !k.pointer)?.keys;
                  return row("action", action, "key", action.name, keys?.length ? keys.join("  ") : at(action));
                })}
                {touches.tuning.map((number) => {
                  const now = tuned?.find((t) => t.name === number.name);
                  return row(
                    "tuning",
                    number,
                    "knob",
                    `tuning.${number.name}`,
                    now ? (
                      <span
                        className={own.value}
                        data-set={(now.file !== null && now.value !== now.file) || undefined}
                        title={
                          now.file !== null && now.value !== now.file
                            ? tx`Set to ${numberText(now.value)} while the game runs; the project file says ${numberText(now.file)}`
                            : undefined
                        }
                      >
                        {numberText(now.value)}
                      </span>
                    ) : (
                      at(number)
                    ),
                  );
                })}
                {touches.reads.map((field) => row("reads", field, "thing", field.name, at(field)))}
              </>,
            )}
            {group(
              "writes",
              tx("Writes"),
              "pen",
              touches.writes.length,
              touches.writes.map((field) => row("writes", field, "thing", field.name, at(field))),
            )}
            {group(
              "plays",
              tx("Plays"),
              "sound",
              touches.plays.length,
              touches.plays.map((sound) => row("plays", sound, "sound", sound.name, at(sound))),
            )}
            {group(
              "keeps",
              tx("Keeps"),
              "kept",
              touches.keeps.length,
              touches.keeps.map((key) => row("keeps", key, "kept", key.name, at(key))),
            )}
            {touches.actions.length +
              touches.tuning.length +
              touches.reads.length +
              touches.writes.length +
              touches.plays.length +
              touches.keeps.length ===
              0 && <p className={own.none}>{tx("This script reads, writes, plays and keeps nothing yet.")}</p>}
          </>
        )}
      </div>
    </div>
  );
}
