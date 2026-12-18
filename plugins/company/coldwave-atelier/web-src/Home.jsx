import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { AtelierMark } from "./Chrome.jsx";
import styles from "./Home.module.css";

function Icon({ name }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === "plus" ? (
        <path d="M12 5v14M5 12h14" />
      ) : name === "open" ? (
        <path d="M3 7h7l2 3h9l-3 10H3V7Zm0 0V4h7l2 3h7v3" />
      ) : (
        <>
          <path d="M6 3h9l4 4v14H6V3Zm9 0v5h4" />
          <path d="m9 16 3-4 4 5H9Z" />
        </>
      )}
    </svg>
  );
}

export function Home({ bridge, plugin, tx }) {
  const [items, setItems] = useState(null);
  const [query, setQuery] = useState("");
  const [loadError, setLoadError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [opening, setOpening] = useState(null);
  const session = useRef(null);
  const heading = useId();
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(navigator.language, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [],
  );
  useEffect(() => {
    const current = { live: true, request: 0, opening: false };
    session.current = current;
    const refresh = async () => {
      if (!current.live) return;
      const request = ++current.request;
      setRefreshing(true);
      try {
        const result = await plugin.call("recents.list");
        if (!current.live || request !== current.request) return;
        if (!Array.isArray(result?.items)) throw new Error("Invalid recent drawings response");
        setItems(result.items);
        setLoadError(null);
        if (result.items.length < 5) setQuery("");
      } catch {
        if (current.live && request === current.request) setLoadError(tx.recentsError);
      } finally {
        if (current.live && request === current.request) setRefreshing(false);
      }
    };
    current.refresh = refresh;
    const off = bridge.onMessage((raw) => {
      try {
        if (JSON.parse(raw).event === "recents.changed") void refresh();
      } catch {
        /* Other plugin messages do not affect this list. */
      }
    });
    const onFocus = () => {
      void refresh();
    };
    window.addEventListener("focus", onFocus);
    void refresh();
    return () => {
      current.live = false;
      off?.();
      window.removeEventListener("focus", onFocus);
    };
  }, [bridge, plugin, tx]);
  const run = async (method) => {
    const current = session.current;
    if (!current?.live) return;
    setActionError(null);
    try {
      await plugin.call(method);
    } catch {
      if (current.live) setActionError(method === "command.create" ? tx.createError : tx.openError);
    }
  };
  const open = async (item) => {
    const current = session.current;
    if (!current?.live || current.opening || !item.available) return;
    current.opening = true;
    setOpening(item.id);
    setActionError(null);
    try {
      await plugin.call("recents.open", { id: item.id });
    } catch {
      if (current.live) setActionError(tx.recentOpenError);
    } finally {
      current.opening = false;
      if (current.live) setOpening(null);
    }
  };
  const hasSearch = (items?.length ?? 0) >= 5;
  const search = hasSearch ? query.trim().toLocaleLowerCase() : "";
  const filtered = (items ?? []).filter((item) => item.path.toLocaleLowerCase().includes(search));
  return (
    <main className={styles.home} aria-label={tx.title}>
      <header className={styles.header}>
        <AtelierMark className={styles.mark} />
        <h1>{tx.title}</h1>
      </header>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={() => run("command.create")}>
          <Icon name="plus" />
          <span>{tx.create}</span>
        </button>
        <button
          type="button"
          className={styles.open}
          aria-label={tx.open}
          title={tx.open}
          onClick={() => run("command.open")}
        >
          <Icon name="open" />
        </button>
      </div>
      <section className={styles.recents} aria-labelledby={heading} aria-busy={refreshing}>
        <h2 id={heading}>{tx.recents}</h2>
        {hasSearch && (
          <input
            className={styles.search}
            type="search"
            aria-label={tx.findDrawing}
            placeholder={tx.findDrawing}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        {actionError && (
          <p className={styles.error} role="alert">
            {actionError}
          </p>
        )}
        {loadError && (
          <div>
            <p className={styles.error} role="alert">
              {loadError}
            </p>
            <button
              type="button"
              className={styles.retry}
              aria-label={tx.retryRecents}
              aria-busy={refreshing}
              disabled={refreshing}
              onClick={() => void session.current?.refresh()}
            >
              {tx.retry}
            </button>
          </div>
        )}
        {items === null && !loadError && (
          <p className={styles.empty} role="status">
            {tx.loadingRecents}
          </p>
        )}
        {items?.length === 0 && !loadError && (
          <div className={styles.empty}>
            <p>{tx.noRecents}</p>
            <p>{tx.recentHint}</p>
          </div>
        )}
        {!!items?.length && !filtered.length && !loadError && (
          <p className={styles.empty} role="status">
            {tx.noMatches}
          </p>
        )}
        <ul className={styles.list}>
          {filtered.map((item) => {
            const openedAt = Number.isFinite(item.openedAt) ? item.openedAt : 0;
            const savedAt = Number.isFinite(item.savedAt) ? item.savedAt : 0;
            const latest = new Date(Math.max(openedAt, savedAt));
            const hasDate = Math.max(openedAt, savedAt) > 0 && !Number.isNaN(latest.getTime());
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className={styles.row}
                  aria-label={item.path}
                  aria-busy={opening === item.id}
                  disabled={!item.available || opening !== null}
                  onClick={() => open(item)}
                  title={item.path}
                >
                  <span className={styles.fileIcon}>
                    <Icon name="file" />
                  </span>
                  <span className={styles.details}>
                    <span className={styles.name}>
                      {item.path
                        .split(/[\\/]/)
                        .pop()
                        .replace(/\.atelier\.json$/i, "")}
                    </span>
                    <span className={styles.path}>{item.path}</span>
                    <span className={styles.meta}>
                      {!item.available ? (
                        tx.unavailable
                      ) : hasDate ? (
                        <>
                          {savedAt >= openedAt ? tx.lastSaved : tx.lastOpened}{" "}
                          <time dateTime={latest.toISOString()}>{date.format(latest)}</time>
                        </>
                      ) : null}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}
