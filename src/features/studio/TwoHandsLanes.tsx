/** The three test lanes; together has only its engine-reported failing step, never a made-up series. */
import { TwoHandsValues } from "./TwoHandsValues";
import { useTx } from "@/platform/i18n";
import { twoHandLanes, useCurrentTwoHands } from "./twoHands";
import { share, type Span } from "./span";
import surface from "./Surface.module.css";
import hands from "./Hands.module.css";
import own from "./TwoHandsLanes.module.css";

export function TwoHandsLanes({ span }: { span: Span }) {
  const tx = useTx();
  const result = useCurrentTwoHands();
  if (!result) return null;
  return (
    <>
      <TwoHandsValues span={span} />
      {twoHandLanes(result).map((lane, i) => {
        const who = lane.name;
        const name = lane.together ? who : tx`${who}'s alone`;
        return (
          <div
            className={`${surface.row} ${own.row}`}
            key={i}
            data-row="two-hands"
            data-together={lane.together}
            role="group"
            aria-label={name}
          >
            <span className={surface.rowName} title={name}>
              {name}
            </span>
            <div className={`${surface.track} ${hands.lane}`}>
              <i className={hands.line} aria-hidden="true" />
              {lane.marks
                .filter((m) => m.step >= span.from && m.step <= span.to)
                .map((mark, n) => {
                  const step = mark.step;
                  const label = mark.label;
                  return (
                    <span
                      key={n}
                      className={own.mark}
                      data-step={step}
                      data-start={"start" in mark && mark.start === true}
                      data-failed={mark.failed}
                      data-end={share(span, step) > 0.65}
                      title={label}
                      style={{ left: `${share(span, step) * 100}%` }}
                    >
                      <svg viewBox="0 0 12 12" aria-hidden="true">
                        {mark.failed ? <path d="M2 2l8 8M10 2l-8 8" /> : <path d="M6 1l5 5-5 5-5-5z" />}
                      </svg>
                      <span>{label}</span>
                    </span>
                  );
                })}
            </div>
          </div>
        );
      })}
    </>
  );
}
