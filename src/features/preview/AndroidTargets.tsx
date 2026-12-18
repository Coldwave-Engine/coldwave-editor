import { tx } from "@/platform/i18n";
import { isTauri } from "@/platform/ipc";
import { Button, Icon } from "@/ui";
import { usePreview } from "./store";
import styles from "./PreviewWorkspace.module.css";

function deviceState(state: string) {
  switch (state) {
    case "device":
      return tx("Online");
    case "offline":
      return tx("Offline");
    case "unauthorized":
      return tx("Authorization required");
    case "no permissions":
      return tx("Permission required");
    default:
      return tx("Unavailable");
  }
}
export function AndroidTargets({
  disabled,
  open,
}: {
  disabled: boolean;
  open: (action: string, arg?: unknown) => Promise<void>;
}) {
  const { devices, deviceStatus, deviceError } = usePreview();
  const desktop = isTauri();
  return (
    <section className={styles.section} aria-label={tx("Android devices")}>
      <header>
        <h3>{tx("Android devices")}</h3>
        <Button
          size="small"
          variant="ghost"
          icon="refresh"
          disabled={disabled || !desktop || deviceStatus === "loading"}
          onClick={() => void open("preview.discoverAndroid")}
        >
          {tx("Discover devices")}
        </Button>
      </header>
      {!desktop && <p>{tx("Device discovery requires the desktop app.")}</p>}
      {deviceStatus === "idle" && (
        <p className={styles.hint}>
          {tx("Discover devices to check USB devices and running emulators. This may start adb.")}
        </p>
      )}
      {deviceStatus === "loading" && <p role="status">{tx("Discovering Android devices…")}</p>}
      {deviceError && <p role="alert">{deviceError}</p>}
      {deviceStatus === "ready" && !devices.length && (
        <p role="status">{tx("No Android devices found. Connect a device or start an emulator, then try again.")}</p>
      )}
      <ul className={styles.deviceList}>
        {devices.slice(0, 100).map((device) => (
          <li key={device.serial}>
            <Icon name="toolwindow-logcat" size={16} />
            <span>
              <strong>{device.model || device.device || device.serial}</strong>
              <small>{device.serial}</small>
              <small>{deviceState(device.state)}</small>
            </span>
          </li>
        ))}
      </ul>
      {devices.length > 100 && <p className={styles.hint}>{tx("Showing the first 100 devices.")}</p>}
      <Button
        size="small"
        variant="ghost"
        icon="toolwindow-logcat"
        disabled={disabled || !desktop}
        onClick={() => void open("preview.openLogcat")}
      >
        {tx("Open Logcat")}
      </Button>
      <p className={styles.hint}>
        {tx("Select a device in Logcat to view its logs. Choose an emulator in Simulators for its live preview.")}
      </p>
    </section>
  );
}
