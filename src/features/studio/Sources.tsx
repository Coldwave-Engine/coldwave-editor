/**
 * Sources, in the Assets dock: every file the game loads by where it came from (by hand, by a
 * service, brought in), as the engine says it (`assets.sources`), with what was asked or where it
 * came from, when, its licence and what uses it; the engine's own flag for the files with no
 * licence (W1410). A row picked is the inspector's file, whose card says its note
 * (`SourceNote`). Nothing here writes.
 */
import { useEffect } from "react";
import { useTx } from "@/platform/i18n";
import { showCredits, useAssetsMode } from "./assetsMode";
import { MONTHS } from "./gameFiles";
import { Icon } from "./Icon";
import { pickFile, useLibrary } from "./library";
import {
  originOf,
  readSources,
  shownSources,
  sourceCounts,
  useSources,
  type FileFrom,
  type SourceFile,
  type SourcesShown,
} from "./notes";
import { Credits } from "./SourceText";
import { useStudio } from "./store";
import styles from "./Sources.module.css";

/** A note's time as the editor writes a day elsewhere ("24 Nov 14:02"), or the day alone ("5 Nov"). */
export function whenOf(note: FileFrom | undefined): string {
  const at = note?.note?.kept ?? note?.note?.made;
  if (!at) return "";
  const time = new Date(at);
  if (Number.isNaN(time.getTime())) return at;
  const day = `${time.getDate()} ${MONTHS[time.getMonth()]}`;
  const clock = `${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`;
  return /T\d/.test(at) ? `${day} ${clock}` : day;
}

export function SourcesView() {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const reloads = useStudio((s) => s.reloads.length);
  const { files, unlicensed, shown, notes, error } = useSources();
  const uses = useLibrary((s) => s.uses);
  const picked = useLibrary((s) => s.picked);
  const credits = useAssetsMode((s) => s.credits);
  useEffect(() => {
    void readSources();
  }, [project, reloads]);
  const all = files ?? [];
  const counts = sourceCounts(all);
  const rows = shownSources(all, unlicensed, shown);
  const show = (next: SourcesShown) => useSources.setState({ shown: next });
  const segments: [SourcesShown, string, number][] = [
    ["every", tx`Every file ${counts.every}`, counts.every],
    ["hand", tx`By hand ${counts.hand}`, counts.hand],
    ["service", tx`By a service ${counts.service}`, counts.service],
    ["brought", tx`Brought in ${counts.brought}`, counts.brought],
  ];
  const none = unlicensed.length;
  return (
    <div className={styles.sources} data-testid="studio-sources">
      <div className={styles.head}>
        <span className={styles.title}>{tx("Sources")}</span>
        <span className={styles.seg} role="group" aria-label={tx("Which files")}>
          {segments.map(([key, words]) => (
            <button key={key} type="button" aria-pressed={shown === key} onClick={() => show(key)}>
              {words}
            </button>
          ))}
        </span>
        <span className={styles.grow} />
        {none > 0 && (
          <button
            type="button"
            className={styles.warn}
            aria-pressed={shown === "unlicensed"}
            title={tx("The engine finds no licence in their notes and no terms saved beside them")}
            onClick={() => show(shown === "unlicensed" ? "every" : "unlicensed")}
          >
            <Icon name="warn" small />
            {none === 1 ? tx("1 has no licence") : tx`${none} have no licence`}
          </button>
        )}
        <button type="button" className={styles.act} aria-pressed={credits} onClick={() => showCredits(!credits)}>
          {tx("Credits for export")}
        </button>
      </div>
      <div className={styles.body} data-credits={credits || undefined}>
        <div className={styles.table}>
          <div className={styles.row} data-head="">
            <span>{tx("File")}</span>
            <span>{tx("From")}</span>
            <span>{tx("Asked for")}</span>
            <span>{tx("When")}</span>
            <span>{tx("Licence")}</span>
            <span>{tx("Used by")}</span>
          </div>
          <div className={styles.rows} role="listbox" aria-label={tx("Every asset and where it came from")}>
            {error && <p className={styles.note}>{error}</p>}
            {rows.map((file) => (
              <Row
                key={file.path}
                file={file}
                note={notes[file.path]}
                free={!unlicensed.includes(file.path)}
                used={(uses[file.path] ?? []).map((u) => u.name)}
                picked={picked === file.path}
              />
            ))}
            {files && <p className={styles.sum}>{rows.length === 1 ? tx("1 file") : tx`${rows.length} files`}</p>}
          </div>
        </div>
        {/* The table is the dock's width (gen frame 4); a picked file's note is the inspector's
            "Where it came from". Credits for export stand beside it before they are written. */}
        {credits && <Credits onClose={() => showCredits(false)} />}
      </div>
    </div>
  );
}

function Row({
  file,
  note,
  free,
  used,
  picked,
}: {
  file: SourceFile;
  note: FileFrom | undefined;
  free: boolean;
  used: string[];
  picked: boolean;
}) {
  const tx = useTx();
  const said = note?.note;
  const made = originOf(file) === "service";
  const from =
    file.by === "hand" ? tx("by hand") : file.by === "brought" ? tx("brought in") : file.service || tx("a service");
  const asked =
    made && said?.asked ? `“${said.asked}”` : file.by === "brought" && said?.from ? tx`from ${said.from}` : "";
  const service = file.service;
  const licence = file.licence
    ? file.licence
    : file.by === "hand"
      ? tx("yours")
      : free && file.terms
        ? tx`${service}'s, saved`
        : tx("none given");
  return (
    <div
      className={styles.row}
      role="option"
      aria-selected={picked}
      tabIndex={0}
      data-path={file.path}
      onClick={() => pickFile(file.path)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pickFile(file.path);
        }
      }}
    >
      <span className={styles.file}>{file.path}</span>
      <span data-quiet={!made || undefined}>{from}</span>
      <span data-quiet={!asked || undefined}>{asked || "—"}</span>
      <span className={styles.mono}>{whenOf(note)}</span>
      <span data-none={!free || undefined}>{licence}</span>
      <span data-quiet="">{used.length ? used.join(", ") : tx("nothing now")}</span>
    </div>
  );
}
