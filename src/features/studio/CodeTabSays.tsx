/**
 * What the tab strip says at its end among a game's files, before its two marks, as the code
 * frames draw it: held at a line, "Stopped at demo.luau:29 · inside step 257" (code frame 2);
 * with the file in front on trial, "Change 1 of 2 on trial", counted across every file on trial,
 * and the steps to the place before and after (code frame 3). It stands in the strip through upstream's own place for a text's
 * controls there (a text editor wrapper's `tabActions`); the wrapper itself adds nothing.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useEditorStatus } from "@/editor/core/controller";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { registerTextEditorWrapper } from "@/workbench/contributions";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { useFrontFile } from "./frontFile";
import { projectFolder } from "./model";
import { usePause } from "./pause";
import { useStudio } from "./store";
import { grouped } from "./time";
import { useTrial } from "./trial";
import { placeAt, placesAround, placesOf, trialName } from "./trialPlaces";
import css from "./CodeTabSays.module.css";

function TabSays({ path }: { path: string; tabId: string }) {
  const tx = useTx();
  const pause = usePause((s) => s.pause);
  const changes = useTrial((s) => s.changes);
  const front = useFrontFile();
  const caret = useEditorStatus((s) => s.status?.line ?? 0);
  const name = useMemo(() => (changes.length ? trialName(path) : null), [changes, path]);
  const text = front?.path === path ? front.text : null;
  const [read, setRead] = useState<{
    name: string;
    text: string;
    places: number[];
    before: number;
    after: number;
  } | null>(null);
  useEffect(() => {
    if (name === null || text === null) return;
    let live = true;
    const paths = changes.map((c) => c.path);
    void Promise.all([placesOf(name, text), placesAround(paths, name)]).then(
      ([places, around]) => live && setRead({ name, text, places, ...around }),
    );
    return () => {
      live = false;
    };
  }, [name, text, changes]);
  const top = pause?.frames[0];
  if (pause && top) {
    const where = `${top.script.replace(/^.*\//, "")}:${top.line}`;
    const step = grouped(pause.step);
    return (
      <span className={css.says} role="status" data-testid="studio-tab-stopped">
        <i className={css.square} aria-hidden="true" />
        <b>{tx`Stopped at ${where}`}</b>
        <span>{tx`· inside step ${step}`}</span>
      </span>
    );
  }
  const now = read && read.name === name && read.text === text ? read : null;
  if (name === null || !now || now.places.length === 0) return null;
  // Counted across everything on trial: the other files' changes stand before and after this one's.
  const at = now.before + placeAt(now.places, caret + 1) + 1;
  const of = now.before + now.places.length + now.after;
  const step = (run: () => void, words: string, up: boolean) => (
    <button
      type="button"
      className={kit.ib}
      data-says=""
      data-up={up || undefined}
      aria-label={words}
      title={words}
      onClick={run}
    >
      <Icon name="cd" small />
    </button>
  );
  return (
    <>
      <span className={css.says} data-testid="studio-tab-trial" data-at={at} data-of={of}>
        {tx("Change")} <b>{tx`${at} of ${of}`}</b> {tx("on trial")}
      </span>
      {step(() => void executeAction("studio.trial.placeBefore"), tx("The change before"), true)}
      {step(() => void executeAction("studio.trial.placeAfter"), tx("The change after"), false)}
      <span className={css.sep} aria-hidden="true" />
    </>
  );
}

const Text = ({ children }: { children: ReactNode }) => <>{children}</>;

/** A game's scripts and scenes say these in the tab strip. */
export function installCodeTabSays(): () => void {
  return registerTextEditorWrapper({
    id: "studio.codeTab",
    matches: (path) => {
      const { project } = useStudio.getState();
      return project !== null && /\.(luau|toml)$/.test(path) && path.startsWith(`${projectFolder(project)}/`);
    },
    component: Text,
    tabActions: TabSays,
  });
}
