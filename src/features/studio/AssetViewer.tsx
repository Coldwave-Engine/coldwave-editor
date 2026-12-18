/**
 * The asset viewer in the middle pane, where the game is (viewer.ts): a head of 28 with the
 * file's name, what it is and one quiet line of facts, the list's place and the arrows; under
 * it the file as what it is. Esc shuts it; the arrows go to the next file of the list it was
 * opened from; Space plays and stops what plays, and shuts a quick look at what does not.
 */
import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { call, commands } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { revealInFileManagerLabel } from "@/platform/fileManager";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { ViewerRun } from "./ViewerRun";
import { ViewerModel } from "./ViewerModel";
import { sizeText } from "./gameFiles";
import { projectFolder } from "./model";
import { useStudio } from "./store";
import { useViewer, viewKindOf, type ViewKind } from "./viewer";
import { ViewerSound } from "./ViewerSound";
import { ViewerPicture } from "./ViewerPicture";
import { ViewerFont } from "./ViewerFont";
import look from "./Viewer.module.css";

/** What a body of the viewer gives its head and keys: its facts, and what Space does in it. */
export interface Shown {
  /** One quiet line of facts; null while not known. */
  say: (facts: string | null, kind?: string) => void;
  /** Says what Space does: plays and stops; null where nothing plays. */
  play: (toggle: (() => void) | null) => void;
}

/** The file's size, as the disk says; null until read or where it cannot be. */
export function useSize(full: string | null): number | null {
  const [size, setSize] = useState<{ of: string; size: number | null } | null>(null);
  useEffect(() => {
    if (!full) return;
    let current = true;
    void call(commands.fsProbe(full)).then(
      (probe) => current && setSize({ of: full, size: probe.size }),
      () => current && setSize({ of: full, size: null }),
    );
    return () => {
      current = false;
    };
  }, [full]);
  return size?.of === full ? size.size : null;
}

const KIND_WORDS: Record<ViewKind, string> = {
  picture: "Picture",
  atlas: "Atlas",
  sound: "Sound",
  font: "Font",
  model: "Model",
  other: "File",
  run: "Recorded run",
};

/** `overExport`: opened from the export (its largest file), the file stands over it; shut, the export is there again. */
export function AssetViewer({ overExport = false }: { overExport?: boolean }) {
  const tx = useTx();
  const path = useViewer((s) => s.path);
  const list = useViewer((s) => s.list);
  const quick = useViewer((s) => s.quick);
  const project = useStudio((s) => s.project);
  const root = useRef<HTMLDivElement>(null);
  const space = useRef<(() => void) | null>(null);
  const [said, setSaid] = useState<{ of: string; facts: string | null; kind?: string } | null>(null);
  // The keys are the viewer's as soon as it opens, and again on each file it goes to.
  useEffect(() => {
    if (!root.current?.contains(document.activeElement)) root.current?.focus({ preventScroll: true });
  }, [path]);
  // The keys are the viewer's wherever the focus is, but in a field being typed in, a dialog or a
  // menu: Esc shuts it, the arrows go through the list, Space plays (or shuts a quick look).
  useEffect(() => {
    if (!path) return;
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target instanceof Element ? e.target : null;
      const mine = Boolean(t && root.current?.contains(t));
      if (
        !mine &&
        t?.closest(
          "input, textarea, select, [contenteditable=''], [contenteditable=true], .cm-editor, [role=dialog], [role=menu], [role=listbox][aria-label*='Find']",
        )
      )
        return;
      // A button of the viewer has Space for itself, as every button does, and nothing under the viewer has it too.
      if (e.key === " " && mine && t instanceof HTMLButtonElement) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) t.click();
        return;
      }
      const act =
        e.key === "Escape"
          ? "studio.viewer.close"
          : e.key === "ArrowDown" || e.key === "ArrowRight"
            ? "studio.viewer.next"
            : e.key === "ArrowUp" || e.key === "ArrowLeft"
              ? "studio.viewer.previous"
              : null;
      if (e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        if (space.current) space.current();
        else if (quick) void executeAction("studio.viewer.close");
        return;
      }
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      void executeAction(act);
    };
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  }, [path, quick]);
  if (!path || !project) return null;
  const kind = viewKindOf(path) ?? "other";
  const full = `${projectFolder(project)}/${path}`;
  const name = path.replace(/^.*\//, "");
  const at = list.indexOf(path);
  const shown: Shown = {
    say: (facts, kindWords) =>
      setSaid((was) =>
        was?.of === path && was.facts === facts && was.kind === kindWords ? was : { of: path, facts, kind: kindWords },
      ),
    play: (toggle) => {
      space.current = toggle;
    },
  };
  const facts = said?.of === path ? said : null;

  return (
    <div
      ref={root}
      className={look.viewer}
      role="region"
      aria-label={tx`The file ${name}`}
      data-viewer={path}
      data-kind={kind}
      tabIndex={-1}
      // A press on its buttons leaves the keys with the viewer, never with what is under it.
      onPointerUp={() => {
        const at = document.activeElement;
        if (!at || at === document.body || !root.current?.contains(at)) root.current?.focus({ preventScroll: true });
      }}
    >
      <div className={look.head}>
        <b className={look.name} title={path}>
          {name}
        </b>
        <span className={look.kind}>{facts?.kind ?? tx(KIND_WORDS[kind])}</span>
        <span className={look.facts} data-facts="">
          {facts?.facts ?? ""}
        </span>
        <span className={kit.grow} />
        {list.length > 1 && <span className={look.nth}>{tx`${at + 1} of ${list.length}`}</span>}
        <button
          type="button"
          className={kit.ib}
          aria-label={tx("The file before")}
          title={tx("The file before  ↑")}
          disabled={list.length < 2}
          onClick={() => void executeAction("studio.viewer.previous")}
        >
          <Icon name="cr" small className={look.up} />
        </button>
        <button
          type="button"
          className={kit.ib}
          aria-label={tx("The next file")}
          title={tx("The next file  ↓")}
          disabled={list.length < 2}
          onClick={() => void executeAction("studio.viewer.next")}
        >
          <Icon name="cd" small />
        </button>
        {/* The file stands where the game is: the way back says so in words, never a bare ×. */}
        <button
          type="button"
          className={clsx(kit.btn, kit.quiet)}
          title={tx("Close the file  Esc")}
          data-back=""
          onClick={() => void executeAction("studio.viewer.close")}
        >
          {overExport ? tx("Back to the export") : tx("Back to the game")}
        </button>
      </div>
      {kind === "run" ? (
        <ViewerRun key={path} path={path} shown={shown} />
      ) : kind === "sound" ? (
        <ViewerSound key={path} path={path} full={full} shown={shown} />
      ) : kind === "picture" || kind === "atlas" ? (
        <ViewerPicture key={path} path={path} full={full} atlas={kind === "atlas"} shown={shown} />
      ) : kind === "font" ? (
        <ViewerFont key={path} path={path} full={full} shown={shown} />
      ) : kind === "model" ? (
        <ViewerModel key={path} path={path} shown={shown} />
      ) : (
        <ViewerOther key={path} path={path} full={full} shown={shown} />
      )}
    </div>
  );
}

/** A file that is not text and none of the kinds the viewer draws: said so, with its size, never its bytes. */
function ViewerOther({ path, full, shown }: { path: string; full: string; shown: Shown }) {
  const tx = useTx();
  const size = useSize(full);
  useEffect(() => {
    shown.play(null);
    shown.say(size === null ? null : sizeText(size));
  });
  return (
    <div className={look.room} data-room="other">
      <div className={look.other}>
        <p className={look.otherSay}>{tx("This is a file the editor does not show.")}</p>
        <p className={look.otherFacts}>
          {path}
          {size !== null && ` · ${sizeText(size)}`}
        </p>
        <button type="button" className={kit.btn} onClick={() => void executeAction("studio.viewer.reveal", { path })}>
          {tx(revealInFileManagerLabel())}
        </button>
      </div>
    </div>
  );
}
