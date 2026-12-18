import { useEffect, useId, useRef } from "react";
import { useContextKeys } from "@/platform/context";
import { tx } from "@/platform/i18n";
import { subscribeTheme } from "@/platform/themeWatch";
import { Button, EmptyState, Spinner } from "@/ui";
import { useEditorShown } from "@/workbench/contributions";
import { executeAction } from "@/platform/actions";
import { notConnected } from "./chatProtocol";
import { crewSurface } from "./store";
import { crewThemeTokens } from "./theme";
import styles from "./Crew.module.css";

export function CrewEditor() {
  const slot = useRef<HTMLDivElement>(null);
  const id = useId();
  const shown = useEditorShown();
  const popup = useContextKeys((s) => !!(s.popupOpen || s.overlayOpen));
  const status = crewSurface.state((s) => s.status.state);
  useEffect(() => {
    const detach = crewSurface.attach(id);
    void crewSurface.open();
    return detach;
  }, [id]);
  useEffect(() => {
    const sync = () => {
      void crewSurface.theme(document.documentElement.dataset.theme !== "light", crewThemeTokens());
    };
    sync();
    return subscribeTheme(sync);
  }, []);
  useEffect(() => {
    const element = slot.current;
    if (!element) return;
    let frame = 0;
    let previous = "";
    const measure = () => {
      cancelAnimationFrame(frame);
      const r = element.getBoundingClientRect();
      const bounds = {
        x: Math.max(0, r.x),
        y: Math.max(0, r.y),
        width: Math.max(1, r.width),
        height: Math.max(1, r.height),
        visible: shown && !popup && !document.hidden && r.width > 0 && r.height > 0,
      };
      const stamp = JSON.stringify(bounds);
      if (stamp !== previous) {
        previous = stamp;
        void crewSurface.layout(id, bounds);
      }
      // A pane can move without resizing. Track its position while Crew is shown.
      if (shown && !popup && !document.hidden) frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    document.addEventListener("visibilitychange", measure);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      document.removeEventListener("visibilitychange", measure);
    };
  }, [id, shown, popup, status]);
  useEffect(() => {
    if (["ready", "access-required"].includes(status) && shown && !popup && document.activeElement === slot.current)
      void crewSurface.focus();
  }, [status, shown, popup]);
  const loading = status === "loading" || status === "signing-in";
  return (
    <section
      ref={slot}
      className={styles.surface}
      aria-label="Crew"
      data-editor-focus
      tabIndex={-1}
      onFocus={() => void crewSurface.focus()}
    >
      {loading && (
        <EmptyState title={status === "signing-in" ? "Complete Crew sign-in" : "Loading Crew…"}>
          <Spinner />
        </EmptyState>
      )}
      {["signed-out", "session-expired", "sign-in-cancelled"].includes(status) && (
        <EmptyState
          title={
            status === "session-expired"
              ? "Your Crew session has ended"
              : status === "sign-in-cancelled"
                ? "Crew sign-in was cancelled"
                : "Sign in to Crew"
          }
          actions={<Button onClick={() => void crewSurface.signIn()}>{tx("Sign in")}</Button>}
        />
      )}
      {status === "error" && (
        <EmptyState
          title="Crew is unavailable"
          actions={<Button onClick={() => void crewSurface.reload()}>{tx("Retry")}</Button>}
        >
          {tx("Check your connection and try again.")}
        </EmptyState>
      )}
      {status === "not-connected" && (
        <EmptyState
          title={notConnected()}
          actions={
            <>
              <Button onClick={() => void executeAction("plugins.settings")}>{tx("Open Settings")}</Button>
              <Button onClick={() => void crewSurface.reload()}>{tx("Retry")}</Button>
            </>
          }
        />
      )}
      {status === "unsupported" && <EmptyState title="Crew requires macOS 14 or later" />}
    </section>
  );
}
