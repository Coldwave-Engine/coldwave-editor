/**
 * The picked thing's script in the docked Inspector (F3's Script section): the file, which
 * opens in Code at the first line that names the thing, and the `[tuning]` numbers that script
 * reads, scrubbed as the game card scrubs them. Open at rest, as the frame has it.
 */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { numberText } from "./gameSaid";
import { plainName } from "./groups";
import { TuningRow } from "./GameTuning";
import { Folding } from "./InspectorGroups";
import { FusionRoute } from "./FusionRoute";
import { useReadThingScript } from "./thingScript";
import { useTuning } from "./tuning";
import own from "./GameCard.module.css";
import look from "./PartLook.module.css";
import styles from "./Studio.module.css";

export function ScriptPart() {
  const tx = useTx();
  const script = useReadThingScript();
  const values = useTuning((s) => s.values);
  const refused = useTuning((s) => s.refused);
  if (!script) return null;
  const tuned = script.tuning.flatMap((name) => (values ?? []).filter((t) => t.name === name));
  const sum = [script.file, ...tuned.map((t) => `${plainName(t.name)} ${numberText(t.value)}`)].join(" · ");
  return (
    <Folding name="group:script" title={tx("Script")} sum={sum} openAtRest>
      <div className={styles.kv} data-script-file>
        <span className={styles.kvName}>{tx("File")}</span>
        <span className={styles.kvValue}>
          <button
            type="button"
            className={look.link}
            title={tx("Show in Code")}
            onClick={() => void executeAction("studio.why.open", { file: script.file, line: script.line })}
          >
            {script.file}
          </button>
        </span>
        <span />
      </div>
      <FusionRoute file={script.file} />
      {tuned.length > 0 && (
        <div className={own.rows}>
          {tuned.map((t) => (
            <TuningRow
              key={t.name}
              tuned={t}
              title={plainName(t.name)}
              refused={refused?.name === t.name ? refused.text : null}
            />
          ))}
        </div>
      )}
    </Folding>
  );
}
