/**
 * A sentence of the engine's or ours with names in it: the engine writes a name between
 * backticks (`Transform.x`, `main.luau`), and here it is shown in the values' face instead,
 * never with its backticks. One place for it, so every card, menu and line says names alike.
 */
import { Fragment } from "react";
import kit from "@/ui/kit/Kit.module.css";

/** The sentence in runs: plain words, and the names that stood between backticks. */
export function wordsOf(text: string): { name: boolean; text: string }[] {
  const runs: { name: boolean; text: string }[] = [];
  let rest = text;
  for (;;) {
    const open = rest.indexOf("`");
    const close = open < 0 ? -1 : rest.indexOf("`", open + 1);
    // A backtick with no partner is part of the words.
    if (open < 0 || close < 0 || close === open + 1) break;
    if (open > 0) runs.push({ name: false, text: rest.slice(0, open) });
    runs.push({ name: true, text: rest.slice(open + 1, close) });
    rest = rest.slice(close + 1);
  }
  if (rest) runs.push({ name: false, text: rest });
  return runs;
}

/** `text`, its names in the values' face. */
export function Words({ text }: { text: string }) {
  return (
    <>
      {wordsOf(text).map((run, i) =>
        run.name ? (
          <code key={i} className={kit.code}>
            {run.text}
          </code>
        ) : (
          <Fragment key={i}>{run.text}</Fragment>
        ),
      )}
    </>
  );
}
