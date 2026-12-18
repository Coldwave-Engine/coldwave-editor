/**
 * The inspector of a game that does not open (home.html, frame w6): the thing the engine's
 * refusal is written in, as its table writes it. The part on the engine's line is open, the
 * name the engine quotes is underlined in red there, and the engine's words stand under it.
 */
import { useMemo, useState, type ReactNode } from "react";
import clsx from "clsx";
import { Icon as Glyph } from "@/ui";
import { Icon, type IconName } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { faultSpan, partsOf, type TextPart } from "./fault";
import { useFileLines } from "./held";
import { sentenceEnd, type Stop } from "./stop";
import type { TextThing } from "./unrun";
import panel from "./Studio.module.css";
import styles from "./ReadOnly.module.css";

/** `text` with the engine's name on it underlined, when it holds it. */
function marked(text: string, name: string | null): ReactNode {
  const at = name ? text.indexOf(name) : -1;
  if (!name || at === -1) return text;
  return (
    <>
      {text.slice(0, at)}
      <span className={styles.wrong} data-wrong>
        {name}
      </span>
      {text.slice(at + name.length)}
    </>
  );
}

export function ReadThing({
  thing,
  stop,
  mark,
  group,
}: {
  thing: TextThing;
  stop: Stop;
  mark: IconName;
  group: string | null;
}) {
  const lines = useFileLines(thing.file);
  const parts = useMemo(() => (lines ? partsOf(lines, thing.name) : []), [lines, thing.name]);
  const [turned, setTurned] = useState<readonly string[]>([]);
  const file = thing.file.split("/").pop() ?? thing.file;
  const place = `${file}:${thing.line + 1}`;
  // The name the engine quotes, where its line holds it.
  const text = stop.line === null ? null : (lines?.[stop.line] ?? null);
  const span = text === null ? null : faultSpan(text, stop.message);
  const name = text !== null && span ? text.slice(span[0], span[1]) : null;
  const said = (
    <div className={clsx(panel.kv, styles.saidRow)}>
      <span />
      <span className={clsx(kit.q, styles.said)} role="note">
        {sentenceEnd(stop.message)}
      </span>
    </div>
  );
  const holds = (part: TextPart) => part.line === stop.line || part.fields.some((field) => field.line === stop.line);
  const one = (part: TextPart) => {
    const wrong = holds(part);
    const open = wrong !== turned.includes(part.name);
    // Where in the part the name is: the part's own, or one of its values.
    const inHead = wrong && name === part.name && part.line === stop.line;
    const field =
      wrong && !inHead
        ? part.fields.find((f) => f.line === stop.line && (name === null || `${f.key} ${f.value}`.includes(name)))
        : undefined;
    return (
      <section key={`${part.name}:${part.line}`} className={panel.part} aria-label={part.name}>
        <div className={panel.partHead}>
          <button
            type="button"
            className={panel.partFold}
            aria-expanded={open}
            onClick={() =>
              setTurned(turned.includes(part.name) ? turned.filter((n) => n !== part.name) : [...turned, part.name])
            }
          >
            <Glyph name={open ? "chevron-down" : "chevron-right"} size={12} className={panel.partChevron} />
            {inHead ? marked(part.name, name) : part.name}
          </button>
          {!open && part.value !== "" && <span className={clsx(panel.partSum, styles.sum)}>{part.value}</span>}
        </div>
        {open && (
          <div className={panel.partBody}>
            {inHead && said}
            {part.fields.map((f) => (
              <div key={`${f.key}:${f.line}`}>
                <div className={panel.kv}>
                  <span className={panel.kvName}>{f === field && name === f.key ? marked(f.key, name) : f.key}</span>
                  <span className={clsx(panel.kvValue, styles.written)}>
                    {f === field && name !== f.key ? marked(f.value, name) : f.value}
                  </span>
                </div>
                {f === field && said}
              </div>
            ))}
            {part.fields.length === 0 && part.value !== "" && (
              <div className={panel.kv}>
                <span className={panel.kvName} />
                <span className={clsx(panel.kvValue, styles.written)}>
                  {wrong && !inHead ? marked(part.value, name) : part.value}
                </span>
              </div>
            )}
            {wrong && !inHead && !field && said}
          </div>
        )}
      </section>
    );
  };
  return (
    <div className={panel.inspector} data-testid="studio-read-inspector">
      <header className={panel.head}>
        <span className={clsx(panel.headLook, styles.look)} aria-hidden>
          <Icon name={mark} small />
        </span>
        <div className={panel.headWho} data-testid="studio-read-thing">
          <span className={panel.headName}>{thing.name}</span>
          <span className={panel.where}>{group ? `${group} · ${place}` : place}</span>
        </div>
      </header>
      {parts.map(one)}
      {lines !== null && !parts.some(holds) && said}
    </div>
  );
}
