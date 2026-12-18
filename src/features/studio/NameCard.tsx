/**
 * The name card for a new scene or script, over a dimmed window: the name, how it starts, and
 * one line that says exactly which file it makes and where it is added, or why the name will
 * not do. The button names what it makes and waits while the name will not do. ↵ makes it, Esc
 * goes back, and undo takes it back as one step (the engine's own), as the foot says.
 * It starts as the engine's own stub: an empty scene, a script with step and on_scene. The
 * frame's other ways (R3: "A copy of room1", an empty script) are offered beside it when the
 * engine's add makes them (`otherStart`); from an engine that does not, the stub stands alone.
 */
import clsx from "clsx";
import { useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { Icon } from "@/ui/kit/Icon";
import { closeNaming, nameSaid, otherStart, useNaming } from "./naming";
import { useStudio } from "./store";
import { Words } from "./Words";
import kit from "@/ui/kit/Kit.module.css";
import styles from "./NameCard.module.css";

const WIDTH = 420;

/** Where the card stands: over the middle of the game's surface, as the frame draws it, else of the window. */
function place(): { left: number; top: number } {
  const surface = document.querySelector<HTMLElement>('[data-testid="studio-surface"]:not([data-docked])');
  const at = surface?.getBoundingClientRect();
  if (at && at.width > WIDTH) return { left: at.left + (at.width - WIDTH) / 2, top: at.top + 154 };
  return { left: (window.innerWidth - WIDTH) / 2, top: Math.round(window.innerHeight / 4) };
}

export function NameCardHost() {
  const kind = useNaming((s) => s.kind);
  return kind ? <NameCard key={kind} kind={kind} /> : null;
}

function NameCard({ kind }: { kind: "scene" | "script" }) {
  const tx = useTx();
  const info = useStudio((s) => s.info);
  const scene = useStudio((s) => s.scene);
  const refused = useNaming((s) => s.refused);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  // The card opens where the window stands when it is asked for.
  const [at] = useState(place);
  const said = nameSaid(kind, name, info, scene);
  // The other way it can start, when the engine makes it; and whether it was chosen.
  const other = otherStart(kind, info, scene);
  const [chosen, setChosen] = useState(false);
  const start = chosen ? other : null;
  const copied = start && "copy" in start ? start.of : null;
  const title = kind === "scene" ? tx("A new scene") : tx("A new script");
  const undo = shortcutLabel("studio.step.undo");
  // The button names what it makes.
  const target = said.file ?? `it.${kind === "scene" ? "toml" : "luau"}`;
  const make = async () => {
    if (!said.ok || busy) return;
    setBusy(true);
    await executeAction(kind === "scene" ? "studio.scene.new" : "studio.script.new", {
      name: name.trim(),
      ...(start && ("copy" in start ? { from: start.copy } : { empty: true })),
    });
    setBusy(false);
  };
  return (
    <>
      <div className={styles.scrim} onClick={closeNaming} />
      <div
        className={styles.card}
        role="dialog"
        aria-label={title}
        style={{ left: at.left, top: at.top }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            closeNaming();
          }
        }}
      >
        <div className={styles.head}>
          <b>{title}</b>
          <button
            type="button"
            className={kit.ib}
            aria-label={tx("Close")}
            title={tx("Close  Esc")}
            onClick={closeNaming}
          >
            <Icon name="x" small />
          </button>
        </div>
        <label className={styles.field}>
          <span>{tx("Name")}</span>
          <input
            className={styles.name}
            // The card is opened to type a name.
            // oxlint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            spellCheck={false}
            aria-label={tx("Name")}
            value={name}
            disabled={busy}
            onChange={(e) => {
              setName(e.currentTarget.value);
              if (refused) useNaming.setState({ refused: null });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void make();
            }}
          />
        </label>
        <div className={styles.field}>
          <span>{tx("Starts")}</span>
          <span className={clsx(kit.modes, styles.starts)} role="group" aria-label={tx("How it starts")}>
            <button type="button" aria-pressed={!start} onClick={() => setChosen(false)}>
              {kind === "scene" ? tx("Empty") : tx("With step and on_scene")}
            </button>
            {other && (
              <button type="button" aria-pressed={start !== null} onClick={() => setChosen(true)}>
                {"copy" in other ? tx`A copy of ${other.of}` : tx("Empty")}
              </button>
            )}
          </span>
        </div>
        <p
          className={styles.line}
          data-said={refused ? "refused" : said.ok ? undefined : "warn"}
          role={refused ? "alert" : undefined}
        >
          {refused ? (
            refused
          ) : (
            <Words
              text={
                said.ok
                  ? copied !== null
                    ? // R3: "… room1 is not changed." The scene copied is left as it is.
                      tx`Makes \`${said.file}\` as a copy of ${copied} and adds it to the game's scenes. ${copied} is not changed.`
                    : start
                      ? tx`Makes \`${said.file}\` with nothing in it and adds it to the game's scripts.`
                      : kind === "scene"
                        ? scene
                          ? // The scene open now is left as it is (rest frame 3: "room1 is not changed.").
                            tx`Makes \`${said.file}\` and adds it to the game's scenes. ${scene.replace(/\.toml$/, "")} is not changed.`
                          : tx`Makes \`${said.file}\` and adds it to the game's scenes.`
                        : said.after
                          ? tx`Makes \`${said.file}\` and adds it to the game's scripts. It runs every step, after \`${said.after}\`.`
                          : tx`Makes \`${said.file}\` and adds it to the game's scripts. It runs every step.`
                  : said.why === "none"
                    ? tx("A name, please.")
                    : said.why === "letters"
                      ? tx("A name is lowercase letters, digits and _.")
                      : tx`\`${said.file}\` is already in the game.`
              }
            />
          )}
        </p>
        <div className={styles.foot}>
          {/* What is made can be taken back while the name will do; then the engine's undo holds. */}
          <span className={styles.back}>
            {said.ok && undo && (
              <>
                <span className={kit.kbd}>{undo}</span>
                {tx("takes it back")}
              </>
            )}
          </span>
          <button type="button" className={clsx(kit.btn, kit.quiet)} onClick={closeNaming}>
            {tx("Cancel")}
          </button>
          <button
            type="button"
            className={clsx(kit.btn, kit.forward)}
            disabled={!said.ok || busy}
            onClick={() => void make()}
          >
            {tx`Make ${target}`}
          </button>
        </div>
      </div>
    </>
  );
}
