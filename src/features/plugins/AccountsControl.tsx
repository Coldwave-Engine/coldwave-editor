import { useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { openExternalUrl } from "@/platform/openUrl";
import { useProject } from "@/platform/project";
import { Icon, Popup } from "@/ui";
import { registerStatusItem } from "@/workbench/contributions";
import { useAccountServices } from "@/workbench/accountServices";
import styles from "./AccountsControl.module.css";

/** The status-bar menu of the connections that features register as account services. */
function Accounts() {
  const project = useProject((s) => s.project);
  const services = useAccountServices((s) => s.services);
  const anchor = useRef<HTMLButtonElement>(null);
  const lastAutoRefreshMs = useRef(0);
  const [open, setOpen] = useState(false);
  if (!project || !services.size) return null;

  const connections = [...services.values()];
  const connectedLabels = connections.filter(({ snapshot }) => snapshot.connected).map(({ service }) => service.label);
  const allLabels = connections.map(({ service }) => service.label);
  const summaryLabels = connectedLabels.length ? connectedLabels : allLabels;
  const pillSummary =
    summaryLabels.length <= 2
      ? summaryLabels.join(" · ")
      : `${summaryLabels.slice(0, 2).join(" · ")} +${summaryLabels.length - 2}`;

  const name =
    connections.find(({ snapshot }) => snapshot.connected && snapshot.name)?.snapshot.name ||
    connections.find(({ snapshot }) => snapshot.name)?.snapshot.name ||
    tx("Accounts");

  const refresh = (force = false) => {
    const now = Date.now();
    if (!force && now - lastAutoRefreshMs.current < 1500) return;
    lastAutoRefreshMs.current = now;
    for (const { service } of connections) void service.refresh();
  };
  const run = (action: string) => {
    setOpen(false);
    void executeAction(action);
  };
  const openWeb = (url: string) => {
    setOpen(false);
    void openExternalUrl(url);
  };

  const footerActions = connections.flatMap(({ service }) => {
    const openId = service.openAction?.()?.id;
    const signOutId = service.signOutAction?.()?.id;
    return service
      .actions()
      .filter((action) => action.id !== openId && action.id !== signOutId)
      .map((action) => ({ key: `${service.id}:${action.id}`, ...action }));
  });

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={styles.trigger}
        aria-label={`${name} · ${tx("Accounts")}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          const nextOpen = !open;
          setOpen(nextOpen);
          if (nextOpen) refresh(false);
        }}
      >
        <span className={styles.avatar} aria-hidden="true">
          {name !== tx("Accounts") ? (
            name
              .split(/[\s._@-]+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((part) => [...part][0])
              .join("")
              .toLocaleUpperCase()
          ) : (
            <Icon name="settings" size={15} />
          )}
        </span>
        <span className={styles.name}>{name}</span>
        <span className={styles.services}>{pillSummary}</span>
        <Icon name="chevron-up" size={12} />
      </button>
      <Popup
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        placement="top-start"
        aria-label={tx("Accounts")}
        trapFocus
        className={styles.popup}
      >
        <div className={styles.identity}>
          <div>
            <strong>{name}</strong>
            <span className={styles.username}>
              {connectedLabels.length ? `${connectedLabels.length} ${tx("connected")}` : tx("Service connections")}
            </span>
          </div>
          <button
            type="button"
            className={styles.refresh}
            title={tx("Refresh connections")}
            aria-label={tx("Refresh connections")}
            onClick={() => refresh(true)}
          >
            <Icon name="refresh" size={14} />
          </button>
        </div>
        <div className={styles.connections}>
          {connections.map(({ service, snapshot }) => {
            const openTarget = service.openAction?.() ?? null;
            const signOutTarget = service.signOutAction?.() ?? null;
            const webUrl = service.webUrl?.() ?? null;
            return (
              <section key={service.id} className={styles.connection} aria-label={service.connectionLabel()}>
                <div className={styles.connectionHeader}>
                  <div className={styles.connectionTitle}>
                    <span className={styles.connectionStatus} data-connected={snapshot.connected}>
                      <span className={styles.dot} aria-hidden="true" />
                    </span>
                    <strong>{service.label}</strong>
                    <span className={styles.connectionStatus} data-connected={snapshot.connected}>
                      {service.statusText()}
                    </span>
                  </div>
                  {(openTarget || webUrl || signOutTarget) && (
                    <div className={styles.rowActions}>
                      {openTarget && (
                        <button
                          type="button"
                          className={styles.inlineBtn}
                          disabled={openTarget.disabled}
                          aria-label={`${openTarget.label} ${service.label}`}
                          onClick={() => run(openTarget.id)}
                        >
                          {openTarget.label}
                        </button>
                      )}
                      {webUrl && (
                        <button
                          type="button"
                          className={styles.inlineBtn}
                          title={webUrl}
                          aria-label={`${service.label} ${tx("in browser")}`}
                          onClick={() => openWeb(webUrl)}
                        >
                          <span>{tx("Web")}</span>
                          <Icon name="external-link" size={11} />
                        </button>
                      )}
                      {signOutTarget && (
                        <button
                          type="button"
                          className={`${styles.inlineBtn} ${styles.inlineSignOut}`}
                          disabled={signOutTarget.disabled}
                          aria-label={`${tx("Sign out of")} ${service.label}`}
                          onClick={() => run(signOutTarget.id)}
                        >
                          {signOutTarget.label}
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {snapshot.name && snapshot.name !== name && (
                  <span className={styles.connectionAccount}>{snapshot.name}</span>
                )}
              </section>
            );
          })}
        </div>
        <div className={styles.actions}>
          {footerActions.map((action) => (
            <button
              key={action.key}
              type="button"
              className={styles.action}
              disabled={action.disabled}
              onClick={() => run(action.id)}
            >
              <Icon name={action.icon} size={16} />
              {action.label}
            </button>
          ))}
          <button type="button" className={styles.action} onClick={() => refresh(true)}>
            <Icon name="refresh" size={16} />
            {tx("Refresh connections")}
          </button>
        </div>
      </Popup>
    </>
  );
}
export function startAccounts() {
  const refresh = () => {
    for (const { service } of useAccountServices.getState().services.values()) void service.refresh();
  };
  const off = registerStatusItem({ id: "plugins.accounts", align: "left", priority: 1000, component: Accounts });
  const onVisibility = () => {
    if (!document.hidden) refresh();
  };
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", onVisibility);
  const timer = setInterval(onVisibility, 30000);
  refresh();
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", onVisibility);
    off();
  };
}
