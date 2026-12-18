/** BeforeAfter's test-only state: three answers, no frames or series invented from a verdict. */
import { useEffect, useRef } from "react";
import type { EngineComparisonRun } from "@/bindings";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import { testWords } from "./copyWords";
import {
  aloneComparison,
  comparisonField,
  comparisonValue,
  comparisonWriter,
  useTwoHandsComparison,
} from "./twoHandsCompare";
import own from "./TwoHandsEvidence.module.css";

export function TwoHandsEvidence() {
  const tx = useTx();
  const result = useTwoHandsComparison();
  // A region over the picture, not a dialog: it traps nothing, but it takes the focus when it
  // opens and gives it back when it shuts, to what had it, or, that gone (a menu's button, a
  // way that was taken), to the card's own "...".
  const close = useRef<HTMLButtonElement>(null);
  const open = result !== null;
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    close.current?.focus();
    return () => {
      const back = before?.isConnected && before !== document.body ? before : null;
      (back ?? document.querySelector<HTMLElement>("[data-two-hands-more]"))?.focus();
    };
  }, [open]);
  if (!result) return null;
  const differs = result.together?.differs;
  const step = differs?.step;
  const writer = differs?.writer;
  const field = comparisonField(differs);
  const comparison = differs?.comparison;
  const finding = result.together ? testWords(result.together) : null;
  return (
    <section
      className={own.evidence}
      aria-label={tx("Compare")}
      data-testid="two-hands-compare"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") void executeAction("studio.twoHands.compareClose");
      }}
    >
      <header>
        <b>{tx("Compare")}</b>
        <span>
          {step == null ? tx("The first differing step is not known.") : tx`First difference at step ${step}`}
        </span>
        <button
          ref={close}
          type="button"
          className={kit.btn}
          onClick={() => void executeAction("studio.twoHands.compareClose")}
        >
          {tx("Close")}
        </button>
      </header>
      <div className={own.runs}>
        {result.copies.map((copy, i) => {
          const who = copy.who ?? copy.copy;
          const test = result.alone[i]!;
          return (
            <section key={copy.copy} aria-label={tx`${who}'s alone`}>
              <b>{tx`${who}'s alone`}</b>
              <p>{copy.about}</p>
              <p>
                {test.passes === true
                  ? tx("passes alone")
                  : test.passes === false
                    ? tx("fails alone")
                    : tx("not tested")}
              </p>
              {comparison ? (
                <RunValues run={aloneComparison(comparison, copy.copy)} field={field} />
              ) : (
                <p>{tx("Value at the differing step not known.")}</p>
              )}
            </section>
          );
        })}
        <section aria-label={tx("Together")}>
          <b>{tx("Together")}</b>
          <p>{finding ? finding.short || finding.word : tx("Not tested together")}</p>
          {comparison ? (
            <RunValues run={comparison.together} field={field} failed={result.together?.passes === false} />
          ) : (
            <>
              {field && (
                <p data-differing-value="">
                  <b>{field}</b>
                  {": "}
                  <mark className={`${own.value} ${result.together?.passes === false ? own.failed : ""}`}>
                    {differs?.value ?? tx("Not known")}
                  </mark>
                </p>
              )}
              {differs?.writer && <p>{tx`Last written by ${writer}`}</p>}
            </>
          )}
        </section>
      </div>
      <p>
        {comparison
          ? tx("Pictures for these test runs are not known. The test answer does not include them.")
          : tx("Pictures and value history for these test runs are not known. The test answer does not include them.")}
      </p>
      {differs?.was != null && !comparison && (
        <p>{tx("The previous value is the test's reference; it does not identify either hand's value alone.")}</p>
      )}
    </section>
  );
}

/** Small plain rows in the existing Compare columns; every sample is supplied by the engine. */
function RunValues({
  run,
  field,
  failed = false,
}: {
  run: EngineComparisonRun | undefined;
  field: string | null;
  failed?: boolean;
}) {
  const tx = useTx();
  const writer = comparisonWriter(run?.writer);
  return (
    <>
      {run?.present == null ? (
        <p>{tx("Value at the differing step not known.")}</p>
      ) : (
        <p data-differing-value="">
          <b>{field}</b>
          {": "}
          <mark className={`${own.value} ${failed ? own.failed : ""}`}>{comparisonValue(run)}</mark>
        </p>
      )}
      <p>{writer ? tx`Last written by ${writer}` : tx("Last writer not known.")}</p>
      {run?.error && <p>{run.error}</p>}
    </>
  );
}
