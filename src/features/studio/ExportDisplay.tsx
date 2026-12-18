/**
 * What the game asks of the display, in the export's inspector: the most pictures drawn a
 * second (`[window] fps`), whether a picture waits for the display (`[window] vsync`) and, in a
 * 3D game, how large its scene is drawn (`[render] scale`). Each is one undoable step through
 * the engine door; a key the file leaves out shows the engine's own as the field's placeholder.
 * Beside the cap and the scale, what the running game asks now when it is not the file's (a
 * script's `frame.fps(30)`: "now 30"), as `game.info` answers it (engine r457 on).
 */
import clsx from "clsx";
import { useEffect, useState } from "react";
import { useTx } from "@/platform/i18n";
import { call, commands, type EngineDisplayField, type EngineDisplaySettings } from "@/platform/ipc";
import { showContextMenu } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import { Field, PageText, Section } from "./ExportFields";
import { useShip } from "./ship";
import { useStudio } from "./store";
import { setDisplay } from "./displayKeys";
import { useTrial } from "./trial";
import styles from "./ExportView.module.css";

/** The display keys as the project file writes them, read again after each change, an undo or a redo, and any other write. */
function useDisplay(): [EngineDisplaySettings | null, () => void] {
  const project = useStudio((s) => s.project);
  const stack = useTrial((s) => `${s.undo}:${s.redo}`);
  const changed = useShip((s) => s.changedAt);
  const [read, setRead] = useState<{ project: string; said: EngineDisplaySettings | null } | null>(null);
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    if (!project) return;
    let current = true;
    void call(commands.engineDisplay())
      .then((said) => current && setRead({ project, said }))
      .catch(() => current && setRead({ project, said: null }));
    return () => {
      current = false;
    };
  }, [project, asks, stack, changed]);
  return [read?.project === project ? read.said : null, () => setAsks((n) => n + 1)];
}

/** "The display": the cap, waiting for the display, and the scene's scale of a 3D game. */
export function DisplaySection() {
  const t = useTx();
  const [said, again] = useDisplay();
  // What the running game asks now, as the engine answers it; none from an engine before r457.
  const asked = useStudio((s) => s.info?.display ?? null);
  if (!said) return null;
  const set = (field: EngineDisplayField, value: string | null) => void setDisplay(field, value).then(again);
  const fps = said.fps ?? 0;
  const scale = said.scale ?? 1;
  const waits = said.vsync ?? true;
  const askedFps = asked?.fps ?? fps;
  const askedScale = asked?.scale ?? scale;
  // A value in a box of the field's width, a quiet word after it, as the window's two sides are laid out.
  const boxed = (
    key: string,
    label: string,
    value: number | null,
    placeholder: string,
    field: EngineDisplayField,
    note: string,
  ) => (
    <span className={styles.sizeField}>
      <label className={clsx(styles.pageInput, styles.pageBox, styles.sizeBox)}>
        <PageText
          key={`${key}:${value}`}
          label={label}
          mono
          bare
          value={value === null ? "" : String(value)}
          placeholder={placeholder}
          onSet={(typed) => set(field, typed)}
        />
      </label>
      <span className={clsx(styles.fieldQuiet, styles.sizeBox, styles.sizeNote)} title={note}>
        {note}
      </span>
    </span>
  );
  const fpsNote =
    askedFps !== fps
      ? askedFps === 0
        ? t("now no cap")
        : t`now ${askedFps}`
      : fps === 0
        ? t("no cap")
        : t("a second at most");
  const scaleNote =
    askedScale !== scale ? t`now ${askedScale}` : said.threeD ? t("of the frame") : t("2D is drawn whole");
  return (
    <Section title={t("The display")}>
      <Field name={t("Pictures")}>{boxed("fps", t("Most pictures a second"), said.fps, "0", "fps", fpsNote)}</Field>
      <Field name={t("Each picture")}>
        {/* The kit's select, as the page's loader: the engine's two ways of showing a picture. */}
        <button
          type="button"
          className={clsx(styles.pageInput, styles.pageSelect)}
          aria-label={t("Each picture")}
          aria-haspopup="menu"
          onClick={(e) => {
            const at = e.currentTarget.getBoundingClientRect();
            showContextMenu({ x: at.left, y: at.bottom + 4 }, [
              { label: t("Waits for the display"), checked: waits, run: () => set("vsync", null) },
              { label: t("Shown when drawn"), checked: !waits, run: () => set("vsync", "false") },
            ]);
          }}
        >
          <span className={styles.pageSelectValue}>{waits ? t("Waits for the display") : t("Shown when drawn")}</span>
          <Icon name="cd" small />
        </button>
      </Field>
      {(said.threeD || said.scale !== null) && (
        <Field name={t("Scene")}>{boxed("scale", t("Scene scale"), said.scale, "1", "scale", scaleNote)}</Field>
      )}
    </Section>
  );
}
