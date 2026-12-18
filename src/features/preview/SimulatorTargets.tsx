import { executeActionOrThrow } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { isTauri } from "@/platform/ipc";
import { Button } from "@/ui";
import { useDisplay } from "./displayStore";
import styles from "./AppWindows.module.css";
const run = (id: string, arg?: unknown) => void executeActionOrThrow(id, arg).catch(() => {});
export function SimulatorTargets() {
  const { simulators, simulatorStatus, busy } = useDisplay();
  return (
    <section aria-label={tx("Simulators")}>
      <header className={styles.pickerHeader}>
        <h3>{tx("Simulators")}</h3>
        <Button
          size="small"
          variant="ghost"
          icon="refresh"
          disabled={!isTauri() || busy}
          onClick={() => run("preview.discoverSimulators")}
        >
          {tx("Discover simulators")}
        </Button>
      </header>
      <p>
        {tx(
          "Start an Android emulator or boot an iOS Simulator first. Discovery checks adb and Xcode simctl without booting devices or installing runtimes.",
        )}
      </p>
      {simulatorStatus === "loading" && <p role="status">{tx("Looking for simulators…")}</p>}
      {simulators && (
        <>
          {simulators.androidError && (
            <p role="status">{tx("Android discovery failed. Check SDK platform-tools and the running emulator.")}</p>
          )}
          {simulators.iosError && (
            <p role="status">{tx("iOS discovery is unavailable. Check Xcode and its installed simulator runtime.")}</p>
          )}
          {!simulators.targets.length && (
            <p role="status">{tx("No simulators found. Install a runtime and start a device, then try again.")}</p>
          )}
          <ul className={styles.windows}>
            {simulators.targets.map((target) => (
              <li key={target.id}>
                <button
                  type="button"
                  disabled={busy || !target.ready}
                  onClick={() => run("preview.openSimulator", target.id)}
                >
                  <strong>{target.name}</strong>
                  <span>{target.kind === "android" ? tx("Android emulator") : tx("iOS simulator")}</span>
                  <small>
                    {!target.ready
                      ? tx("Start this device first")
                      : target.kind === "ios"
                        ? tx("Live preview (view only)")
                        : tx("Capture and interaction")}
                  </small>
                </button>
              </li>
            ))}
          </ul>
          {simulators.targets.some((target) => target.kind === "ios") && (
            <p>
              {tx("Booted iOS simulators stream live frames in view-only mode; interact directly in Xcode Simulator.")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
