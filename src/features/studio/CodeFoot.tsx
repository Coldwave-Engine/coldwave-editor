/**
 * The foot of the game's column beside the text, as the Editor frame's Code state has it: one
 * line of what the last change did to the running game. With a change on trial it is what the
 * game's test said of the run as it stands ("The run passes with the change on trial"; where it
 * differs when it does not); otherwise the last time a script was loaded again. Nothing while
 * neither is known.
 */
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import { useGameTest } from "./gameTest";
import { useStudio } from "./store";
import { useTrial } from "./trial";
import own from "./CodeGame.module.css";

export function CodeFoot() {
  const tx = useTx();
  const onTrial = useTrial((s) => s.changes.length > 0);
  const test = useGameTest((s) => (s.running ? null : s.result));
  const last = useStudio((s) => s.reloads.at(-1) ?? null);
  let ok: boolean;
  let says: string;
  if (onTrial && test) {
    ok = test.passed;
    says = test.passed
      ? tx("The run passes with the change on trial")
      : test.step === null
        ? tx("The run does not pass with the change on trial")
        : tx`With the change on trial the run differs at step ${test.step}`;
  } else if (last) {
    ok = last.ok;
    const file = last.script.replace(/^.*\//, "");
    says = last.ok
      ? tx`Reloaded at step ${last.step}. The game kept running.`
      : tx`${file} did not load at step ${last.step}. The game runs the one before.`;
  } else return null;
  return (
    <p className={own.foot} data-testid="studio-code-foot" data-ok={ok} role="status">
      <Icon name={ok ? "okc" : "warn"} small />
      <span>{says}</span>
    </p>
  );
}
