/**
 * Where a picked file came from, in its card: its source note as the engine reads it
 * (`assets.from`): for a file a service made, the service, the model, what was asked, what it was
 * shown, the try and its seed, the terms and the cost; for a file brought in, where it came from
 * and its licence; for a file with no note, that it was made by hand. And whether it changed
 * since it came, by the engine's own hash.
 */
import { useEffect, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "./Icon";
import { ChainRows } from "./make/ChainRows";
import { readFrom, readSources, useSources, type FileFrom } from "./notes";
import { whenOf } from "./Sources";
import studioCss from "./Studio.module.css";

export function SourceNote({ path }: { path: string }) {
  const tx = useTx();
  const from = useSources((s) => s.notes[path]);
  const unlicensed = useSources((s) => s.unlicensed.includes(path));
  const [open, setOpen] = useState(true);
  // The path the engine last refused: a file the game does not load has no answer.
  const [refusedFor, setRefusedFor] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void readFrom(path).then((got) => {
      if (!current) return;
      setRefusedFor(got === null ? path : null);
      // The Inspector can open before Sources: read the other steps' notes too.
      if (got?.note?.chain) void readSources();
    });
    return () => {
      current = false;
    };
  }, [path]);
  // A file the game does not load has no answer from the engine: the card says nothing of it.
  if (refusedFor === path && !from) return null;
  return (
    <section className={studioCss.part} aria-label={tx("Where it came from")}>
      <div className={studioCss.partHead}>
        <button type="button" className={studioCss.partFold} aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? "cd" : "cr"} small className={studioCss.partChevron} />
          {tx("Where it came from")}
        </button>
        {/* The note as written: its file, a press away in Code. */}
        {from?.note_file && (
          <button
            type="button"
            className={studioCss.partSum}
            onClick={() => void executeAction("studio.assets.open", { path: from.note_file })}
          >
            {from.note_file}
          </button>
        )}
      </div>
      {open && from && <Facts path={path} from={from} unlicensed={unlicensed} />}
    </section>
  );
}

function Facts({ path, from, unlicensed }: { path: string; from: FileFrom; unlicensed: boolean }) {
  const tx = useTx();
  const note = from.note;
  const rows: [string, string, string?][] = [];
  if (from.by === "service" && note) {
    if (note.service) rows.push([tx("Service"), note.service]);
    if (note.through) rows.push([tx("Through"), note.through]);
    if (note.model) rows.push([tx("Model"), note.model]);
    if (note.asked) rows.push([tx("Asked"), `“${note.asked}”`]);
    if (note.like?.length) rows.push([tx("Like"), note.like.join(", ")]);
    if (note.try !== undefined) {
      const tried = note.try;
      const seed = note.seed;
      rows.push([tx("Try"), seed === undefined ? String(tried) : tx`${tried} · seed ${seed}`]);
    }
    rows.push([tx("Terms"), note.terms ? tx`saved, ${note.terms}` : tx("none saved"), note.terms ? undefined : "none"]);
    if (note.cost) rows.push([tx("Cost"), note.cost]);
  } else if (from.by === "brought") {
    rows.push([tx("Made"), note?.from ? tx`brought in from ${note.from}` : tx("brought in")]);
    rows.push([
      tx("Licence"),
      note?.licence ?? (unlicensed ? tx("none given") : tx("its terms, saved")),
      note?.licence || !unlicensed ? undefined : "none",
    ]);
  } else {
    rows.push([tx("Made"), tx("by hand, in this editor or another")]);
    rows.push([tx("Note"), tx("nothing to credit"), "quiet"]);
  }
  const when = whenOf(from);
  if (when) rows.push([from.by === "brought" ? tx("Came in") : tx("Kept"), when]);
  if (from.came)
    rows.push([
      tx("Since then"),
      from.changed ? tx("changed since it came") : tx("as it came"),
      from.changed ? "changed" : "quiet",
    ]);
  if (from.problem) rows.push([tx("Note"), from.problem, "none"]);
  return (
    <div className={studioCss.partBody}>
      {rows.map(([name, value, state]) => (
        <div key={name} className={studioCss.kv}>
          <span className={studioCss.kvName}>{name}</span>
          <span className={studioCss.kvValue} data-state={state} data-source="">
            {value}
          </span>
        </div>
      ))}
      <ChainRows path={path} />
    </div>
  );
}
