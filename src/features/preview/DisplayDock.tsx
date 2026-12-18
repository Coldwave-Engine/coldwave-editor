import { useRef, useState, type ReactNode } from "react";
import { executeActionOrThrow } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { Button, Input } from "@/ui";
import { Popup } from "@/ui/Popup";
import { useDisplay } from "./displayStore";
import { displayHelp } from "./displayCapabilities";
import { DisplayTargets } from "./DisplayTargets";
import styles from "./AppWindows.module.css";

const run = (id: string, arg?: unknown) => void executeActionOrThrow(id, arg).catch(() => {});
export function DisplayDock({
  fit,
  onFit,
  bezel,
  onBezel,
  children,
}: {
  fit: boolean;
  onFit: () => void;
  bezel: boolean;
  onBezel: () => void;
  children?: ReactNode;
}) {
  const { session, frame, permissions, agentStatus } = useDisplay();
  const [options, setOptions] = useState(false);
  const [text, setText] = useState("");
  const anchor = useRef<HTMLButtonElement>(null);
  const interactive = session?.interactive ?? false;
  const inputAvailable = session?.simulator === "android" || (!session?.simulator && permissions?.input);
  return (
    <div className={styles.dock} role="group" aria-label={tx("Device Preview controls")}>
      <DisplayTargets>{children}</DisplayTargets>
      <Button
        size="small"
        variant="ghost"
        aria-label={tx("Device Preview input mode")}
        aria-pressed={interactive}
        disabled={!session || (!interactive && (!inputAvailable || !frame))}
        title={
          interactive
            ? session?.simulator
              ? tx("Interact with simulator")
              : tx("Interact with controls")
            : tx("View only")
        }
        onClick={() => run("preview.displayMode", !interactive)}
      >
        {interactive ? tx("Interact") : tx("View")}
      </Button>
      <Button
        size="small"
        variant="ghost"
        aria-pressed={agentStatus !== "idle"}
        disabled={!session || (agentStatus === "idle" && (!inputAvailable || !frame))}
        title={
          agentStatus === "idle" ? tx("Allow agent control of Device Preview") : tx("Take control of Device Preview")
        }
        onClick={() => run(agentStatus === "idle" ? "preview.resumeDisplayAgent" : "preview.takeDisplayControl")}
      >
        {agentStatus === "idle"
          ? tx("Agent")
          : agentStatus === "granting"
            ? tx("Cancel agent control")
            : agentStatus === "stopping"
              ? tx("Retry taking control")
              : tx("Take control")}
      </Button>
      <Button
        size="small"
        variant="ghost"
        aria-pressed={fit}
        disabled={!frame}
        title={tx("Fit preview to panel")}
        onClick={onFit}
      >
        {tx("Fit")}
      </Button>
      <Button
        ref={anchor}
        size="small"
        variant="ghost"
        icon="more-horizontal"
        aria-label={tx("Device Preview options")}
        aria-haspopup="dialog"
        aria-expanded={options}
        title={tx("Device Preview options")}
        onClick={() => setOptions((value) => !value)}
      />
      <Popup
        open={options}
        anchor={anchor}
        placement="top-end"
        trapFocus
        className={styles.options}
        aria-label={tx("Device Preview options")}
        onClose={(reason) => {
          setOptions(false);
          if (reason === "escape") run("preview.displayMode", false);
        }}
      >
        <p>{displayHelp(session)}</p>
        {session?.simulator && (
          <Button size="small" variant="ghost" aria-pressed={bezel} onClick={onBezel}>
            {tx("Device frame")}
          </Button>
        )}
        {session?.simulator === "android" && (
          <Button
            size="small"
            variant="ghost"
            disabled={!interactive || !frame}
            title={tx("Rotate simulator")}
            onClick={() => run("preview.rotateSimulator")}
          >
            {tx("Rotate simulator")}
          </Button>
        )}
        {session && !session.simulator && !permissions?.input && (
          <Button size="small" variant="ghost" onClick={() => run("preview.displayPermission", "input")}>
            {tx("Allow Accessibility")}
          </Button>
        )}
        {interactive && (
          <form
            className={styles.textEntry}
            onSubmit={(event) => {
              event.preventDefault();
              if (text) run("preview.displayInput", { type: "text", text });
            }}
          >
            <Input
              value={text}
              onChange={(event) => setText(event.target.value)}
              aria-label={
                session?.simulator ? tx("Text for the selected simulator") : tx("Text for the selected app window")
              }
              maxLength={512}
            />
            <Button size="small" type="submit" disabled={!text}>
              {tx("Send text")}
            </Button>
          </form>
        )}
        {session && (
          <Button
            size="small"
            variant="ghost"
            onClick={() => {
              setOptions(false);
              run("preview.stopDisplay");
            }}
          >
            {tx("Disconnect")}
          </Button>
        )}
      </Popup>
    </div>
  );
}
