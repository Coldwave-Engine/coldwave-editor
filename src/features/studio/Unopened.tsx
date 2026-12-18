/**
 * A game that does not open (home.html, frame w6): the window opens all the same. Its things
 * are read from its text, the problem stands where the timeline would be (one sentence, the
 * file and line, the lines around it) and the transport says the game did not open. Nothing
 * covers the stage.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import clsx from "clsx";
import { useShallow } from "zustand/react/shallow";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { openExternalUrl } from "@/platform/openUrl";
import { useProject } from "@/platform/project";
import kit from "@/ui/kit/Kit.module.css";
import { useDock } from "./dock";
import { faultSpan, firstSentence } from "./fault";
import { useExcerpt } from "./held";
import { declaredFix, folderFiles, missingFix, writeFix, type StartFix } from "./startFix";
import { call, commands } from "@/platform/ipc";
import { sentenceEnd, stopOf, type Stop } from "./stop";
import { useStudio } from "./store";
import { readGame, useReadGame, type ReadGame, type TextThing } from "./unrun";
import held from "./Held.module.css";
import styles from "./Unopened.module.css";

/** The problem the game did not start with, while no picture of it is on the stage; null otherwise. */
export function useUnopened(): Stop | null {
  const stop = useStudio(useShallow(stopOf));
  const drawn = useStudio((s) => s.picture !== null);
  const unopened = stop !== null && stop.when === "start" && !drawn ? stop : null;
  // What the window shows of it then is its text.
  const root = useProject((s) => s.project?.root ?? null);
  const wanted = unopened !== null && root !== null;
  useEffect(() => {
    if (wanted && useReadGame.getState().root !== root) void readGame(root);
  }, [wanted, root]);
  return unopened;
}

/** The thing whose table holds the problem's line: the last one written at or before it, in that file. */
export function thingAt(things: readonly TextThing[], file: string | null, line: number | null): TextThing | null {
  if (!file || line === null) return null;
  const before = things.filter((thing) => thing.file === file && thing.line <= line);
  return before.reduce<TextThing | null>((last, thing) => (!last || thing.line >= last.line ? thing : last), null);
}

/** The problem's sentence with its file and line: "demo.toml, line 6: …"; null without a file. */
function useStopSaid(stop: Stop): string | null {
  const tx = useTx();
  const file = stop.name?.split("/").pop() ?? null;
  const line = stop.line === null ? null : stop.line + 1;
  const words = sentenceEnd(stop.message);
  const [name, error] = [file, words];
  return file && line !== null ? tx`${file}, line ${line}: ${words}` : file ? tx`${name}: ${error}` : null;
}

/**
 * At the right of the transport, before Record: the game did not open. Its title is why (the
 * file and line), and pressed it leads there: a dock panel open over the timeline's place is
 * shut, so the reason stands there; with none, the file is opened at the line.
 */
export function DidNotOpen({ stop }: { stop: Stop }) {
  const tx = useTx();
  const name = useProject((s) => s.project?.name ?? "");
  const said = useStopSaid(stop) ?? sentenceEnd(stop.message);
  const panel = useDock((s) => s.panel);
  const go = () => {
    if (panel !== null) useDock.setState({ panel: null });
    else if (stop.file) void executeAction("studio.stop.open");
  };
  return (
    <span className={styles.say} role="status" data-testid="studio-did-not-open">
      <button type="button" className={styles.sayButton} title={said} onClick={go}>
        <svg className={clsx(held.sign, styles.sign)} viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" />
        </svg>
        {tx`${name} did not open`}
      </button>
    </span>
  );
}

/**
 * The one fix the problem has, when it has an honest one (`startFix.ts`): a part's declared
 * name, or the file of the game's folder near the missing one; null otherwise.
 */
function useStartFix(stop: Stop): StartFix | null {
  const root = useProject((s) => s.project?.root ?? null);
  const declared = useMemo(() => declaredFix(stop), [stop]);
  // A missing file's fix is found by reading the folder: kept with the problem it was found for.
  const [missing, setMissing] = useState<{ stop: Stop; fix: StartFix | null } | null>(null);
  useEffect(() => {
    if (stop.code !== "E0401" || !root) return;
    let live = true;
    const read = (file: string) => call(commands.fsReadText(`${root}/${file}`)).catch(() => null);
    void folderFiles(root)
      .then((files) => missingFix(stop, files, read))
      .then((fix) => live && setMissing({ stop, fix }));
    return () => {
      live = false;
    };
  }, [stop, root]);
  return declared ?? (missing?.stop === stop ? missing.fix : null);
}

/** What was read of the game to say this: "1 problem · game.toml, 4 scenes, 11 scripts read". */
function useRead(game: ReadGame | null): string {
  const tx = useTx();
  const errors = useStudio((s) => s.check.filter((p) => p.error).length);
  const problems = errors <= 1 ? tx("1 problem") : tx`${errors} problems`;
  if (!game) return problems;
  const { project, scenes: count, scripts } = game;
  const scenes = count === 1 ? tx("1 scene") : tx`${count} scenes`;
  const written = scripts === 1 ? tx("1 script") : tx`${scripts} scripts`;
  return tx`${problems} · ${project}, ${scenes}, ${written} read`;
}

/** In the timeline's place: the sentence, the ways on, and the line between its neighbours. */
export function OpenFoot({ stop, game }: { stop: Stop; game: ReadGame | null }) {
  const tx = useTx();
  // The line stands third of four, as the frame's does.
  const lines = useExcerpt(stop, 2);
  const file = stop.name?.split("/").pop() ?? null;
  const line = stop.line === null ? null : stop.line + 1;
  // The engine's first sentence is the headline; what else it said stands under it.
  const [words, rest] = firstSentence(sentenceEnd(stop.message));
  const [name, error] = [file, words];
  const said = file && line !== null ? tx`${file}, line ${line}: ${words}` : file ? tx`${name}: ${error}` : null;
  const read = useRead(game);
  const fix = useStartFix(stop);
  const [writing, setWriting] = useState(false);
  const write = async (fix: StartFix) => {
    setWriting(true);
    try {
      await writeFix(fix);
      // The line is written: the game is started again, and opens.
      await executeAction("studio.stop.retry");
    } finally {
      setWriting(false);
    }
  };
  const to = fix?.to ?? "";
  const placeOf = (name: string, line: number) => tx`${name}, line ${line}`;
  const engine = useStudio((s) => s.engine?.version ?? null);
  // A game in C# on an engine built without it (E0482): said plainly, with what to do, never a dead frame.
  if (stop.code === "E0482" || /\bE0482\b/.test(stop.message)) return <CsharpFoot stop={stop} read={read} />;
  // C# with no .NET SDK on this computer (E0310): where to get it, and to look again once it is there.
  if (stop.code === "E0310" || /\bE0310\b/.test(stop.message)) return <DotnetFoot stop={stop} read={read} />;
  // A game last tested on a newer engine than this one: what it needs, never only the line it stopped on.
  const now = Number(/\br(\d+)\b/.exec(engine ?? "")?.[1] ?? NaN);
  if (game?.madeFor && game.madeFor > now) return <NewerFoot stop={stop} read={read} made={game.madeFor} now={now} />;
  return (
    <div className={styles.foot} role="alert" data-when="start" data-testid="studio-stop">
      <div className={styles.said}>
        <h2 className={styles.sentence}>{said ?? tx("The game could not start")}</h2>
        {(said === null || rest !== "") && (
          <p className={styles.next}>{said === null ? `${words} ${rest}`.trim() : rest}</p>
        )}
        {(stop.file || fix) && (
          <div className={styles.acts}>
            {/* The one fix, filled, as the frame draws it; the line itself stays the quiet way. */}
            {fix && (
              <button
                type="button"
                className={clsx(kit.btn, kit.forward)}
                disabled={writing}
                title={placeOf(fix.file, fix.line + 1)}
                onClick={() => void write(fix)}
              >
                {tx`Write ${to}`}
              </button>
            )}
            {stop.file && (
              <button
                type="button"
                className={clsx(kit.btn, kit.quiet)}
                onClick={() => void executeAction("studio.stop.open")}
              >
                {file && line !== null ? tx`Open ${file} at line ${line}` : tx`Open ${file ?? ""}`}
              </button>
            )}
          </div>
        )}
      </div>
      <div className={styles.source}>
        {lines !== null && lines.length > 0 && (
          <pre className={styles.lines} aria-label={tx`${file ?? ""} around line ${line ?? 0}`}>
            {lines.map((l) => (
              <span key={l.number} className={styles.line} data-at={l.at || undefined}>
                <i className={styles.number}>{l.number}</i>
                {l.at ? <Faulty text={l.text} message={stop.message} /> : l.text}
                {"\n"}
              </span>
            ))}
          </pre>
        )}
        {/* The engine's code for it is not drawn (the frame has none): it is the line's tip. */}
        <div className={styles.read} title={stop.code ?? undefined} data-testid="studio-stop-read">
          {read}
        </div>
      </div>
    </div>
  );
}

/** The engine's line with the name it quotes underlined, when the line holds it. */
function Faulty({ text, message }: { text: string; message: string }) {
  const span = faultSpan(text, message);
  if (!span) return <>{text}</>;
  return (
    <>
      {text.slice(0, span[0])}
      <u>{text.slice(span[0], span[1])}</u>
      {text.slice(span[1])}
    </>
  );
}

/**
 * A game whose scripts are C#, on an engine built without C# (E0482): the window is open on its
 * files all the same (things, scenes, Code, the game card), and here, in the timeline's place,
 * what plays it: the engine's download with C# (its name ends in `-csharp`; it needs the .NET
 * SDK 10 or later), chosen in the engine's settings. The engine's own words stand under it.
 */
function CsharpFoot({ stop, read }: { stop: Stop; read: ReactNode }) {
  const tx = useTx();
  return (
    <div className={styles.foot} role="alert" data-when="start" data-csharp="" data-testid="studio-stop">
      <div className={styles.said}>
        <h2 className={styles.sentence}>{tx("This game's scripts are C#. This build's engine plays Luau games.")}</h2>
        <p className={styles.next}>
          {tx(
            "Its files, scenes and things are here to read and change. To play it, choose Coldwave's engine with C# (its download's name ends in -csharp; it needs the .NET SDK 10 or later).",
          )}
        </p>
        <div className={styles.acts}>
          <button
            type="button"
            className={clsx(kit.btn, kit.forward)}
            onClick={() => void executeAction("studio.engine.choose")}
          >
            {tx("Choose the engine…")}
          </button>
          {stop.file && (
            <button
              type="button"
              className={clsx(kit.btn, kit.quiet)}
              onClick={() => void executeAction("studio.stop.open")}
            >
              {tx`Open ${stop.name?.split("/").pop() ?? ""}`}
            </button>
          )}
        </div>
      </div>
      <div className={styles.source}>
        <p className={styles.next} data-testid="studio-stop-engine">
          {sentenceEnd(stop.message)}
        </p>
        <div className={styles.read} title={stop.code ?? undefined} data-testid="studio-stop-read">
          {read}
        </div>
      </div>
    </div>
  );
}

/**
 * A game whose `replay` stamp names a newer engine than the one running (the game made for
 * r481, the editor's engine r457): what it stopped on is most likely what that engine added.
 * Said plainly in the timeline's place, with the way to a newer engine; the window is open on
 * its files all the same, and the engine's own words, with the line, stand under it.
 */
function NewerFoot({ stop, read, made, now }: { stop: Stop; read: ReactNode; made: number; now: number }) {
  const tx = useTx();
  const [game, editor] = [`r${made}`, `r${now}`];
  const said = useStopSaid(stop) ?? sentenceEnd(stop.message);
  const file = stop.name?.split("/").pop() ?? "";
  const line = stop.line === null ? null : stop.line + 1;
  return (
    <div className={styles.foot} role="alert" data-when="start" data-newer="" data-testid="studio-stop">
      <div className={styles.said}>
        <h2
          className={styles.sentence}
        >{tx`This game needs a newer engine: it was made with ${game}, and the editor's is ${editor}.`}</h2>
        <p className={styles.next}>
          {tx`Its files, scenes, things and code are here to read and change. To play it, choose engine ${game} or later, or update the editor, whose engine comes with it.`}
        </p>
        <div className={styles.acts}>
          <button
            type="button"
            className={clsx(kit.btn, kit.forward)}
            onClick={() => void executeAction("studio.engine.choose")}
          >
            {tx("Choose the engine…")}
          </button>
          {stop.file && (
            <button
              type="button"
              className={clsx(kit.btn, kit.quiet)}
              onClick={() => void executeAction("studio.stop.open")}
            >
              {line !== null ? tx`Open ${file} at line ${line}` : tx`Open ${file}`}
            </button>
          )}
        </div>
      </div>
      <div className={styles.source}>
        <p className={styles.next} data-testid="studio-stop-engine">
          {said}
        </p>
        <div className={styles.read} title={stop.code ?? undefined} data-testid="studio-stop-read">
          {read}
        </div>
      </div>
    </div>
  );
}

/** Where the .NET SDK is downloaded: Microsoft's own page. */
const DOTNET_DOWNLOAD = "https://dotnet.microsoft.com/download";

/**
 * A game whose scripts are C#, on a computer without the .NET SDK (E0310): the engine compiles
 * C# with it. Said plainly in the timeline's place, with the download and a way to look again
 * once it is installed, never a blank or a spinner. The engine's own words stand under it.
 */
function DotnetFoot({ stop, read }: { stop: Stop; read: ReactNode }) {
  const tx = useTx();
  return (
    <div className={styles.foot} role="alert" data-when="start" data-dotnet="" data-testid="studio-stop">
      <div className={styles.said}>
        <h2 className={styles.sentence}>{tx("This game's scripts are C#, and this computer has no .NET SDK.")}</h2>
        <p className={styles.next}>
          {tx(
            "The engine compiles C# with the .NET SDK, version 10 or later. Install it, then check again: the game starts once it is found. Its files, scenes and things are here meanwhile.",
          )}
        </p>
        <div className={styles.acts}>
          <button
            type="button"
            className={clsx(kit.btn, kit.forward)}
            onClick={() => void openExternalUrl(DOTNET_DOWNLOAD)}
          >
            {tx("Get the .NET SDK")}
          </button>
          <button
            type="button"
            className={clsx(kit.btn, kit.quiet)}
            onClick={() => void executeAction("studio.stop.retry")}
          >
            {tx("Check again")}
          </button>
        </div>
      </div>
      <div className={styles.source}>
        <p className={styles.next} data-testid="studio-stop-engine">
          {sentenceEnd(stop.message)}
        </p>
        <div className={styles.read} title={stop.code ?? undefined} data-testid="studio-stop-read">
          {read}
        </div>
      </div>
    </div>
  );
}
