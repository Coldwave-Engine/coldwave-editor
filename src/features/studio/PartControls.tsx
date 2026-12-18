import { useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Said } from "@/ui/kit/Said";
import { Icon, Popup, T, wordMatch } from "@/ui";
import { plainName } from "./groups";
import { inOurWords, partAbout, partsToAdd, useParts } from "./parts";
import { useStudio } from "./store";
import styles from "./Studio.module.css";
import { Words } from "./Words";

/**
 * At the foot of the docked Inspector: "Add a part" opens the parts the picked thing can be
 * given, as the running game lists them (the game's own first), each with what it is in the
 * engine's words when the engine says; typing narrows them. Under it, what came of the last
 * one asked for. A row runs the action a shortcut or an agent would.
 */
export function AddPart() {
  const tx = useTx();
  const components = useStudio((s) => s.components);
  const values = useStudio((s) => s.values);
  const selection = useStudio((s) => s.selection);
  const said = useParts((s) => (s.said && s.said.entity === selection ? s.said : null));
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { own, engine } = partsToAdd(components, values);
  if (own.length + engine.length === 0 && !said) return null;
  return (
    <div className={styles.addPart}>
      {own.length + engine.length > 0 && (
        <button
          ref={button}
          type="button"
          className={styles.addPartButton}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-testid="studio-add-part"
          onClick={() => setOpen(!open)}
        >
          <T>Add a part</T>
        </button>
      )}
      <Popup
        open={open}
        onClose={() => setOpen(false)}
        anchor={button}
        placement="bottom-start"
        className={styles.partPicker}
        aria-label={tx("Add a part")}
      >
        <PartPicker
          own={own}
          engine={engine}
          about={(name) => {
            return partAbout(components.find((c) => c.name === name)?.about);
          }}
          onPick={(name) => {
            setOpen(false);
            void executeAction("studio.part.add", name);
          }}
        />
      </Popup>
      {said &&
        (said.problem ? (
          <EngineWords text={said.text} />
        ) : (
          <p className={styles.partNote} role="status" data-testid="studio-part-note">
            {said.text}
          </p>
        ))}
    </div>
  );
}

/** The parts to give, narrowed by what is typed: the arrows move through them, Enter gives one. */
function PartPicker({
  own,
  engine,
  about,
  onPick,
}: {
  own: string[];
  engine: string[];
  about: (name: string) => string | null;
  onPick: (name: string) => void;
}) {
  const tx = useTx();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const matches = (name: string) =>
    !query || wordMatch(plainName(name), query) !== null || wordMatch(name, query) !== null;
  const groups = [
    { label: tx("This game's parts"), names: own.filter(matches) },
    { label: tx("The engine's parts"), names: engine.filter(matches) },
  ].filter((g) => g.names.length > 0);
  const shown = groups.flatMap((g) => g.names);
  const at = Math.min(active, Math.max(0, shown.length - 1));
  return (
    <div className={styles.pickerBody}>
      <input
        className={styles.pickerFind}
        value={query}
        placeholder={tx("Find a part")}
        aria-label={tx("Find a part")}
        aria-controls="studio-part-list"
        aria-activedescendant={shown.length ? `studio-part-${shown[at]}` : undefined}
        spellCheck={false}
        autoComplete="off"
        data-autofocus
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setActive((at + step + shown.length) % Math.max(1, shown.length));
          } else if (e.key === "Enter" && shown[at]) {
            e.preventDefault();
            onPick(shown[at]);
          }
        }}
      />
      <div id="studio-part-list" role="listbox" aria-label={tx("Parts")} className={styles.pickerList}>
        {groups.map((g) => (
          <div key={g.label} role="group" aria-label={g.label}>
            <div className={styles.pickerGroup} aria-hidden>
              {g.label}
            </div>
            {g.names.map((name) => {
              const says = about(name);
              return (
                <div
                  key={name}
                  id={`studio-part-${name}`}
                  role="option"
                  aria-label={plainName(name)}
                  aria-describedby={says ? `studio-part-${name}-about` : undefined}
                  aria-selected={shown[at] === name}
                  className={styles.pickerRow}
                  onPointerMove={() => setActive(shown.indexOf(name))}
                  onClick={() => onPick(name)}
                >
                  <span className={styles.pickerName}>{plainName(name)}</span>
                  {says && (
                    <span id={`studio-part-${name}-about`} className={styles.pickerAbout}>
                      {says}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
        {shown.length === 0 && (
          <p className={styles.pickerNone}>
            <T>No part by that name.</T>
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Why a part was not put on or taken off, in the engine's words: its code (`E1111`) apart
 * at the end, and the names it quotes between backticks in the code face.
 */
function EngineWords({ text }: { text: string }) {
  const coded = /^([EW]\d{4}):\s*([\s\S]*)$/.exec(text);
  const said = coded ? coded[2]! : text;
  // Every sentence on the screen starts with a capital, as the engine's may not, and says "thing".
  const ours = inOurWords(said);
  const sentence = ours.charAt(0).toUpperCase() + ours.slice(1);
  return (
    <p className={styles.partProblem} role="status" data-testid="studio-part-problem">
      <Icon name="error" size={14} className={styles.problemMark} />
      <span className={styles.problemText}>
        {/* The engine's code is its reader's: under Details, never at the end of the line. */}
        <Said plain={<Words text={sentence} />} said={coded ? `${coded[1]}: ${sentence}` : null} />
      </span>
    </p>
  );
}

/** By a part's name in the docked Inspector: takes the part off the picked thing. */
export function RemovePart({ component }: { component: string }) {
  const tx = useTx();
  const name = plainName(component);
  return (
    <button
      type="button"
      className={styles.partRemove}
      aria-label={tx`Remove ${name}`}
      onClick={() => void executeAction("studio.part.remove", { component })}
    >
      <T>Remove</T>
    </button>
  );
}
