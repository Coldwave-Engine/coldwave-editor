/**
 * The composer's row where the layout carries the conversation: after the agent, its model,
 * its effort and its mode, each a control of its own. A menu opens above the composer and
 * inside its column, so neither the text being written nor what is beside the conversation
 * is covered. What each agent offers is worked out in rowControls.ts.
 */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type { AgentConfigOption } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { Icon, Popup, T } from "@/ui";
import { SelectListbox } from "@/ui/Select";
import { configPickerOptions } from "./ConfigPickers";
import {
  ASKS,
  EDITS,
  NEVER,
  nextMode,
  PLANS,
  rowControls,
  SEARCH_FROM,
  type ModeChoice,
  type ModeControl,
} from "./rowControls";
import { chooseOwnCopy, useOwnCopy } from "./ownCopy";
import { useSharedHands } from "./sharedHands";
import styles from "./ComposerRow.module.css";

/** The state of the agent's model list while a new conversation waits for it. */
export interface ModelCatalog {
  refreshing: boolean;
  loadingSettings?: boolean;
  error: string | null;
  onRefresh: () => void;
}

interface Item {
  value: string;
  label: string;
  /** The mark of its family of modes (agents frame 3), as an SVG path on a 16 grid. */
  mark?: string;
  /** The closed control's text for this row, when the label is too long for the row. */
  short?: string;
  detail?: string;
  /** Chosen only after a yes given in the menu. */
  ask?: boolean;
}

export function ComposerRow({
  provider,
  config,
  values,
  onChange,
  catalog,
}: {
  /** The agent's id: the modes of the agents built in are named by what each does. */
  provider: string;
  config: readonly AgentConfigOption[];
  /** Chosen values that override `current`, by option id. */
  values?: Record<string, string>;
  onChange: (option: string, value: string) => void;
  /** Only a new conversation has a list still to arrive. */
  catalog?: ModelCatalog;
}) {
  const tx = useTx();
  // What Plans only says of itself follows the engine in use (sharedHands.ts).
  useSharedHands((s) => s.shared);
  const { model, effort, params, mode } = rowControls(provider, config, values);
  const now = (o: AgentConfigOption) => values?.[o.id] ?? o.current ?? null;
  const items = (o: AgentConfigOption): Item[] =>
    o.values.map((v) => ({ value: v.value, label: tx(v.name), detail: v.description ?? undefined }));
  return (
    <>
      {(model || catalog) && (
        <ModelControl model={model} value={model ? now(model) : null} onChange={onChange} catalog={catalog} />
      )}
      {effort && (
        <RowMenu
          name={tx("Effort")}
          value={now(effort)}
          items={items(effort)}
          onChoose={(v) => onChange(effort.id, v)}
        />
      )}
      {params.map((o) => {
        const chosen = o.values.find((v) => v.value === now(o));
        // A bare On or Off says nothing in a row: it is said with its name.
        const bare = chosen && /^(on|off|true|false)$/i.test(chosen.name);
        return (
          <RowMenu
            key={o.id}
            name={tx(o.name)}
            value={now(o)}
            shown={bare ? `${tx(o.name)}: ${tx(chosen.name)}` : undefined}
            items={items(o)}
            onChoose={(v) => onChange(o.id, v)}
          />
        );
      })}
      {mode && <ModeMenu mode={mode} onChange={onChange} fresh={!!catalog} />}
    </>
  );
}

/**
 * Where a new conversation in a game works, at the foot of its mode list, where its engine makes
 * copies: in the person's game (its changes on trial there), or in a copy of its own whose change
 * reaches the game only when the person lands it.
 */
function WhereChoice() {
  const tx = useTx();
  const offered = useOwnCopy((s) => s.offered);
  const chosen = useOwnCopy((s) => s.chosen);
  if (!offered) return null;
  const rows: [boolean, string, string][] = [
    [false, tx("In your game"), tx("Its changes are made in your game, on trial.")],
    [true, tx("In its own copy"), tx("It works in a copy of the game; nothing reaches your game until you land it.")],
  ];
  return (
    <div role="radiogroup" aria-label={tx("Where it works")} className={styles.where}>
      <p className={styles.whereHead}>{tx("Where it works")}</p>
      {rows.map(([copy, label, detail]) => (
        <button
          key={label}
          type="button"
          role="radio"
          aria-checked={chosen === copy}
          className={styles.row}
          onClick={() => void chooseOwnCopy(copy)}
        >
          <span className={styles.check}>{chosen === copy && <Icon name="check" size={12} />}</span>
          <span className={styles.rowText}>
            <span>{label}</span>
            <span className={styles.detail}>{detail}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

const ALLOWED_KEY = "coldwave.conversation.neverAsks";

/** Each family's mark, as the frame draws it: an eye, a lock, the trial's diamond, a ringed tick. */
const MODE_MARKS: Record<string, string> = {
  [PLANS]:
    "M1.6 8S4 3.6 8 3.6 14.4 8 14.4 8 12 12.4 8 12.4 1.6 8 1.6 8zM8 6.2a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 0 0 0-3.6z",
  [ASKS]: "M4 7.4h8v6.1H4zM5.6 7.4V5.4a2.4 2.4 0 0 1 4.8 0v2",
  [EDITS]: "M8 3.2l4.8 4.8L8 12.8 3.2 8z",
  [NEVER]: "M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.3 8.2l1.9 1.9 3.6-3.8",
};

function Mark({ d, className, size = 14 }: { d: string; className?: string; size?: number }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d={d} stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The projects in which a mode that never asks has been allowed, by root. */
function allowedProjects(): Record<string, true> {
  try {
    return JSON.parse(localStorage.getItem(ALLOWED_KEY) ?? "{}") as Record<string, true>;
  } catch {
    return {};
  }
}

function ModeMenu({
  mode,
  onChange,
  fresh,
}: {
  mode: ModeControl;
  onChange: (option: string, value: string) => void;
  /** A new conversation: where it works is chosen here too. */
  fresh: boolean;
}) {
  const tx = useTx();
  const root = useProject((s) => s.project?.root ?? null);
  const [allowed, setAllowed] = useState(() => (root ? !!allowedProjects()[root] : false));
  const [known, setKnown] = useState(root);
  if (known !== root) {
    setKnown(root);
    setAllowed(root ? !!allowedProjects()[root] : false);
  }
  const allow = () => {
    setAllowed(true);
    if (!root) return;
    try {
      localStorage.setItem(ALLOWED_KEY, JSON.stringify({ ...allowedProjects(), [root]: true }));
    } catch {
      // Not remembered: it is asked again next time.
    }
  };
  const choose = (choice: ModeChoice | null | undefined) => {
    for (const [option, value] of choice?.set ?? []) onChange(option, value);
  };
  return (
    <RowMenu
      name={tx("Mode")}
      value={mode.current}
      items={mode.choices.map((c) => ({
        value: c.id,
        label: c.verbatim ? c.label : tx(c.label),
        mark: c.verbatim ? undefined : MODE_MARKS[c.label],
        short: c.short && tx(c.short),
        detail: c.detail,
        ask: c.risky && !allowed,
      }))}
      onChoose={(id) => choose(mode.choices.find((c) => c.id === id))}
      onAllow={allow}
      // The key that changes the mode while writing; it never lands on a mode not yet allowed.
      onShiftTab={() => choose(nextMode(mode, allowed))}
      note={
        mode.choices.some((c) => c.label === EDITS)
          ? tx("Not held on trial: files outside the game's folder, and anything a command sends off this computer.")
          : undefined
      }
      head={{ text: tx("What its changes become"), key: "⇧Tab" }}
      after={fresh ? <WhereChoice /> : undefined}
    />
  );
}

/** The composer a control of the row sits in, and where its text is written. */
const composerOf = (control: Element | null) => control?.closest<HTMLElement>("[data-agent-composer]") ?? null;
const textOf = (composer: Element | null) =>
  composer?.querySelector<HTMLElement>('[contenteditable="true"], textarea') ?? null;

/**
 * A menu of the row: anchored to the composer, so it opens above it and never wider than it;
 * it starts at its control's left edge, or ends at the composer's right one where it would
 * go past. Esc and a choice put the caret back in the text.
 */
function useMenu() {
  const anchor = useRef<HTMLButtonElement>(null);
  const [host, setHost] = useState<{ composer: HTMLElement | null; style: CSSProperties } | null>(null);
  const close = (toText: boolean) => {
    setHost(null);
    if (toText) (textOf(composerOf(anchor.current)) ?? anchor.current)?.focus({ preventScroll: true });
  };
  const open = host !== null;
  const composer = host?.composer ?? null;
  // The composer is the popup's anchor, so a press in it is not one outside: it closes here.
  useEffect(() => {
    if (!composer) return;
    const press = (e: PointerEvent) => {
      if (!anchor.current?.contains(e.target as Node)) setHost(null);
    };
    composer.addEventListener("pointerdown", press, true);
    return () => composer.removeEventListener("pointerdown", press, true);
  }, [composer]);
  return {
    anchor,
    open,
    toggle: () => {
      if (open) return setHost(null);
      const control = anchor.current;
      const inside = composerOf(control);
      const [at, box] = [control?.getBoundingClientRect(), inside?.getBoundingClientRect()];
      setHost({
        composer: inside,
        style:
          at && box
            ? ({
                "--row-menu-at": `${at.left - box.left}px`,
                // To 6 from the window's right edge, as the frame's menus reach (agents frame 3).
                "--row-menu-room": `${Math.max(box.width, window.innerWidth - 6 - box.left)}px`,
              } as CSSProperties)
            : {},
      });
    },
    close,
    popup: {
      open,
      anchor: composer ?? anchor,
      placement: "top-start" as const,
      style: host?.style,
      restoreFocus: false,
      onClose: (reason: "escape" | "outside" | "action") => close(reason !== "outside"),
    },
  };
}

/** A value; its list opens above the composer, each row a name over what it does. */
function RowMenu({
  name,
  value,
  shown,
  items,
  onChoose,
  onAllow,
  onShiftTab,
  head,
  note,
  foot,
  after,
}: {
  name: string;
  value: string | null;
  /** The closed control's text, when it is not the chosen row's. */
  shown?: string;
  items: readonly Item[];
  onChoose: (value: string) => void;
  /** A row that asks was answered with a yes. */
  onAllow?: () => void;
  /** Shift+Tab in the composer's text. */
  onShiftTab?: () => void;
  /** The list's own head: what it is, and the key that steps through it. */
  head?: { text: string; key: string };
  /** What the rows do not cover, closing the list. */
  note?: string;
  /** A line under the rows. */
  foot?: string;
  /** More under the list: a choice of its own. */
  after?: ReactNode;
}) {
  const tx = useTx();
  const { anchor, open, toggle, close, popup } = useMenu();
  const [asking, setAsking] = useState<string | null>(null);
  const typed = useRef({ text: "", at: 0 });
  const asked = useRef<string | null>(null);
  const asks = useRef(false);
  const ask = (value: string) => {
    asks.current = true;
    setAsking(value);
  };
  const current = items.find((i) => i.value === value);
  // Where any row has a mark, every row keeps its place, so the names line up.
  const marked = items.some((i) => i.mark);
  const text = shown ?? current?.short ?? current?.label ?? tx("Default");
  const whole = shown ?? current?.label ?? tx("Default");

  const shiftTab = useRef(onShiftTab);
  useEffect(() => {
    shiftTab.current = onShiftTab;
  });
  const keyed = !!onShiftTab;
  useEffect(() => {
    if (!keyed) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      const text = textOf(composerOf(anchor.current));
      if (!text || !(e.target instanceof Node) || !text.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      shiftTab.current?.();
    };
    // Before the editor's own keys: there Shift+Tab steps through the agent's raw mode setting.
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [keyed, anchor]);

  const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>("[data-row]")];
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const rows = rowsOf(e.currentTarget);
    const at = rows.findIndex((r) => r.contains(document.activeElement));
    const go = (to: number) => {
      e.preventDefault();
      rows[(to + rows.length) % rows.length]?.focus();
    };
    if (e.key === "ArrowDown") return go(at + 1);
    if (e.key === "ArrowUp") return go(at - 1);
    if (e.key === "Home") return go(0);
    if (e.key === "End") return go(rows.length - 1);
    if (e.key.length !== 1 || e.key === " " || e.metaKey || e.ctrlKey || e.altKey) return;
    // Letters typed in quick succession find the row that starts with them.
    const ahead = typed.current;
    ahead.text = e.timeStamp - ahead.at < 800 ? ahead.text + e.key.toLowerCase() : e.key.toLowerCase();
    ahead.at = e.timeStamp;
    const found = items.findIndex((i) => i.label.toLowerCase().startsWith(ahead.text));
    if (found >= 0) go(found);
  };
  const shut = (toText: boolean) => {
    setAsking(null);
    close(toText);
  };
  const choose = (item: Item) => {
    shut(true);
    if (item.value !== value) onChoose(item.value);
  };
  return (
    <>
      <Control
        mark={current?.mark}
        ref={anchor}
        name={name}
        text={text}
        whole={whole}
        open={open}
        popup="listbox"
        onClick={() => {
          setAsking(null);
          toggle();
        }}
      />
      <Popup
        {...popup}
        onClose={(reason) => {
          setAsking(null);
          popup.onClose(reason);
        }}
        role="presentation"
        className={styles.menu}
      >
        {head && (
          <p className={styles.head}>
            <span>{head.text}</span>
            <kbd>{head.key}</kbd>
          </p>
        )}
        <div role="listbox" aria-label={name} className={styles.rows} onKeyDown={onKey}>
          {items.map((item, at) => {
            const chosen = item.value === value;
            const body: ReactNode = (
              <>
                <span className={styles.check}>{chosen && <Icon name="check" size={12} />}</span>
                {marked && <span className={styles.mark}>{item.mark && <Mark d={item.mark} />}</span>}
                <span className={styles.rowText}>
                  <span>{item.label}</span>
                  {item.detail && <span className={styles.detail}>{tx(item.detail)}</span>}
                </span>
              </>
            );
            if (asking === item.value) {
              // Asked here, in the row, the first time in a project: no window over the work.
              return (
                <div key={item.value} role="option" aria-selected={false} className={styles.asking}>
                  <span className={styles.asked}>{body}</span>
                  <span className={styles.ask} data-marked={marked || undefined}>
                    <span>{tx("Let it work this way in this game?")}</span>
                    <button
                      type="button"
                      data-row=""
                      // The answer that changes nothing has the focus: Enter is never a yes by accident.
                      ref={(el) => {
                        if (!el || !asks.current) return;
                        asks.current = false;
                        el.focus({ preventScroll: true });
                      }}
                      className={styles.answer}
                      onClick={() => {
                        asked.current = item.value;
                        setAsking(null);
                      }}
                    >
                      {tx("Keep asking")}
                    </button>
                    <button
                      type="button"
                      data-row=""
                      className={styles.answer}
                      onClick={() => {
                        onAllow?.();
                        choose(item);
                      }}
                    >
                      {tx("Allow it here")}
                    </button>
                  </span>
                </div>
              );
            }
            return (
              <button
                key={item.value}
                type="button"
                role="option"
                data-row=""
                aria-selected={chosen}
                data-autofocus={chosen || (!current && at === 0) || undefined}
                ref={(el) => {
                  // Back from its question, the row has the focus again.
                  if (!el || asked.current !== item.value) return;
                  asked.current = null;
                  el.focus({ preventScroll: true });
                }}
                className={styles.row}
                onClick={() => (item.ask && !chosen ? ask(item.value) : choose(item))}
              >
                {body}
              </button>
            );
          })}
        </div>
        {note && <p className={styles.note}>{note}</p>}
        {foot && <p className={styles.foot}>{foot}</p>}
        {after}
      </Popup>
    </>
  );
}

/** The model: a list of models and nothing else; a long list has a search field. */
function ModelControl({
  model,
  value,
  onChange,
  catalog,
}: {
  model: AgentConfigOption | null;
  value: string | null;
  onChange: (option: string, value: string) => void;
  catalog?: ModelCatalog;
}) {
  const tx = useTx();
  const { anchor, open, toggle, close, popup } = useMenu();
  const chosen = model?.values.find((v) => v.value === value);
  const unavailable = !!catalog && value !== null && !chosen;
  const text = unavailable ? tx`${value} (unavailable)` : (chosen?.name ?? tx("Default"));
  const count = model?.values.length ?? 0;
  let body: ReactNode;
  if (model && count > 0) {
    body = (
      <SelectListbox
        aria-label={tx("Model")}
        value={value}
        options={configPickerOptions(model, [], false)}
        searchable={count >= SEARCH_FROM}
        listClassName={styles.models}
        onChoose={(v) => {
          onChange(model.id, v);
          close(true);
        }}
      />
    );
  } else {
    body = (
      <p className={styles.note} role="status">
        {catalog?.refreshing ? <T>Loading models…</T> : <T>No models reported by this agent.</T>}
      </p>
    );
  }
  return (
    <>
      <Control ref={anchor} name={tx("Model")} text={text} whole={text} open={open} popup="dialog" onClick={toggle} />
      {catalog?.loadingSettings && (
        <span className={styles.status} role="status">
          <T>Loading model settings…</T>
        </span>
      )}
      <Popup {...popup} aria-label={tx("Model")} className={styles.modelMenu}>
        {unavailable && (
          <p className={styles.note} role="alert">
            <T>Choose another model before starting.</T>
          </p>
        )}
        {body}
        {/* The list refreshes by itself; only a refresh that failed is said, with a way to ask again. */}
        {catalog?.error && (
          <p className={styles.note} role="alert">
            {tx`Could not refresh models: ${catalog.error}`}{" "}
            <button type="button" className={styles.answer} disabled={catalog.refreshing} onClick={catalog.onRefresh}>
              <T>Refresh models</T>
            </button>
          </p>
        )}
      </Popup>
    </>
  );
}

function Control({
  ref,
  mark,
  name,
  text,
  whole,
  open,
  popup,
  onClick,
}: {
  ref: React.Ref<HTMLButtonElement>;
  /** The value's mark, before its name. */
  mark?: string;
  name: string;
  text: string;
  /** The value's whole name, said on hover where the row shows a short one. */
  whole: string;
  open: boolean;
  popup: "listbox" | "dialog";
  onClick: () => void;
}) {
  return (
    <button
      ref={ref}
      type="button"
      data-row-control=""
      className={styles.control}
      aria-label={name}
      aria-haspopup={popup}
      aria-expanded={open}
      title={`${name}: ${whole}`}
      onClick={onClick}
    >
      {mark && <Mark d={mark} size={12} className={styles.controlMark} />}
      <span className={styles.text}>{text}</span>
    </button>
  );
}
