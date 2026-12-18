/** agents frame 8: two hands, their own tests, and the together finding. */
import { useRef, useState, type ReactNode } from "react";
import type { EngineCopy, EngineLines } from "@/bindings";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Menu } from "@/ui";
import { useCopies } from "./copies";
import { testWords, whyOf } from "./copyWords";
import { Explained } from "./CopiesGroup";
import { Icon } from "@/ui/kit/Icon";
import { useCurrentTwoHands, useTwoHands } from "./twoHands";
import { TwoHandsControls } from "./TwoHandsControls";
import own from "./TwoHands.module.css";
import card from "./LandingCard.module.css";

/** "room1.toml:62 +2 −1": where a change is, and its lines added and taken out when the engine counted them. */
function changedAt(line: EngineLines, copy: EngineCopy): string {
  const file = copy.files?.find((f) => f.path === line.path);
  const added = line.added ?? file?.added;
  const removed = line.removed ?? file?.removed;
  return [
    line.from == null ? line.path : `${line.path}:${line.from}`,
    added ? `+${added}` : "",
    removed ? `−${removed}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function TwoHandsCard({ rowKey, children }: { rowKey: string; children: ReactNode }) {
  const tx = useTx();
  const copies = useCopies((s) => s.copies);
  const copyBusy = useCopies((s) => s.busy !== null);
  const busy = useTwoHands((s) => s.busy);
  const said = useTwoHands((s) => s.error);
  const saidOf = useTwoHands((s) => s.errorOf);
  const held = useTwoHands((s) => s.held);
  const result = useCurrentTwoHands();
  const [other, setOther] = useState("");
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const hand = /^hand:(\d+)$/.exec(rowKey)?.[1];
  const copy = copies?.find((c) => String(c.hand) === hand);
  if (!copy || !copies || copies.length < 2) return <>{children}</>;
  const others = copies.filter((c) => c.copy !== copy.copy);
  const selected = others.find((c) => c.copy === other)?.copy ?? others[0]!.copy;
  const shown = result?.copies.some((c) => c.copy === copy.copy) ? result : null;
  const failed = shown?.together?.passes === false;
  const disabled = busy || copyBusy;
  // An error is its two hands': on another hand's card it would read as that hand's.
  const error = said && (!saidOf || saidOf.includes(copy.copy)) ? said : null;
  const finding = shown?.together ? testWords(shown.together) : null;
  const writer = shown?.together?.differs?.writer;
  return (
    <div className={card.card}>
      {!shown && <div className={own.above}>{children}</div>}
      <section aria-label={tx("Two hands")} data-testid="two-hands">
        <div className={card.head}>
          <b>{tx("Two hands")}</b>
          {shown && (
            <span className={card.state} data-state={failed && !held ? "held" : undefined}>
              {held
                ? tx("Held")
                : failed
                  ? tx("Fail together")
                  : shown.together?.passes === true
                    ? tx("Pass together")
                    : tx("Not tested together")}
            </span>
          )}
          {shown && <TwoHandsControls copies={shown.copies} failed={failed} busy={disabled} />}
        </div>
        {shown?.copies.map((c, i) => {
          const test = shown.alone[i]!;
          const lines = shown.together?.hands?.find((h) => h.copy === c.copy)?.lines ?? [];
          const where = lines.map((l) => changedAt(l, c)).join(", ");
          return (
            <div className={own.hand} key={c.copy} data-hand-copy={c.copy}>
              <b>{c.who ?? c.copy}</b>
              <span className={own.lines}>{where}</span>
              <span className={own.verdict} data-passes={test.passes}>
                {test.passes === true
                  ? tx("passes alone")
                  : test.passes === false
                    ? tx("fails alone")
                    : tx("not tested")}
              </span>
              <span className={own.about} data-hand-about="">
                {c.about}
              </span>
            </div>
          );
        })}
        {finding && (
          <div className={`${card.say} ${own.finding}`} data-testid="two-hands-finding">
            <Explained why={shown?.together?.line ? whyOf(shown.together.line) : null}>
              <b data-failed={failed}>{tx("Together")}</b>
              {", "}
              {finding.short || finding.word}
              {writer && <>; {tx`last written by ${writer}`}</>}
            </Explained>
          </div>
        )}
        {failed && !held && (
          <div>
            {shown.copies.map((c, i) => {
              const who = c.who ?? c.copy;
              const other = shown.copies[i === 0 ? 1 : 0];
              const next = other.who ?? other.copy;
              const step = shown.together?.differs?.step;
              const lines = shown.together?.hands?.find((h) => h.copy === other.copy)?.lines;
              const file = lines?.map((l) => `${l.path}:${l.from}`).join(", ");
              return (
                <button
                  type="button"
                  className={own.way}
                  key={c.copy}
                  disabled={disabled}
                  onClick={() => void executeAction("studio.twoHands.choose", i)}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="m6 4 4 4-4 4" />
                  </svg>
                  <b>{i === 0 ? tx`Land ${who}'s; ${next} builds on it` : tx`Land ${who}'s; send ${next}'s back`}</b>
                  <span>
                    {i === 0
                      ? step == null
                        ? tx`${next} gets the finding as its next task.`
                        : tx`${next} gets step ${step} and the finding as its next task.`
                      : file && step != null
                        ? tx`${next} sees step ${step}, in Code, at ${file}.`
                        : tx`${next} gets the finding with the change sent back.`}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              className={own.way}
              disabled={disabled}
              onClick={() => void executeAction("studio.twoHands.choose", "hold")}
            >
              <Icon name="eye" />
              <b>{tx("Hold both and look")}</b>
              <span>{tx("Neither lands. The three runs open in Compare.")}</span>
            </button>
          </div>
        )}
        {held && <p className={card.say}>{tx("Both held. Neither change has landed.")}</p>}
        {error && (
          <p className={card.say} role="alert">
            {error}
          </p>
        )}
        {!shown && (
          <div className={own.test}>
            <button
              ref={anchor}
              type="button"
              className={own.picker}
              aria-label={tx("Test with another hand")}
              aria-haspopup="menu"
              aria-expanded={open && !disabled}
              disabled={disabled}
              onClick={() => setOpen(!open)}
            >
              {others.find((c) => c.copy === selected)?.who ?? selected}
            </button>
            <Menu
              open={open && !disabled}
              onClose={() => setOpen(false)}
              anchor={anchor}
              items={others.map((c) => ({
                label: c.who ?? c.copy,
                verbatim: true,
                run: () => setOther(c.copy),
              }))}
              placement="bottom-start"
              aria-label={tx("Test with another hand")}
            />
            <button
              type="button"
              disabled={disabled || copy.busy || others.find((c) => c.copy === selected)?.busy}
              onClick={() => void executeAction("studio.twoHands.test", [copy.copy, selected])}
            >
              {busy ? tx("Testing…") : tx("Test together")}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
