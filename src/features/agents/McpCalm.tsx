/**
 * The MCP servers popup in a game's conversation, calm: the rows the frame's
 * Connections draw (name over one quiet line of what it is, groups in sentence case), with no
 * pills, dots or capitals. The game's engine is first and said for what it is; the editor's own
 * tools next; then the servers this game's folder adds and those of every project, and what an
 * agent's own settings bring. A switch is for this conversation only.
 */
import { useTx } from "@/platform/i18n";
import clsx from "clsx";
import { IDE_MCP_SETTINGS_PAGE, type NativeCliMcpItem, type ResolvedSessionMcp, type SessionMcpItem } from "./mcpModel";
import styles from "./McpCalm.module.css";

/** The name agents see the engine's server under (ide_engine::MCP_SERVER_NAME). */
export const ENGINE_SERVER = "coldwave";

/** What the engine's server is doing: joined to the game on screen, or playing a game of its own. */
export function engineServerWords(item: SessionMcpItem, tx: (text: string) => string): string {
  const args = item.server?.args ?? [];
  return args.some((a) => a === "--join" || a === "--join-file" || a.startsWith("--join"))
    ? tx("The game's engine, joined to the game on screen")
    : tx("The game's engine, with a game of its own");
}

export function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={styles.switch}
      onClick={() => onChange(!on)}
    >
      <span className={styles.knob} />
    </button>
  );
}

export function Row({
  name,
  sub,
  title,
  mono,
  off,
  children,
}: {
  name: React.ReactNode;
  sub: string;
  title?: string;
  mono?: boolean;
  off?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.row} data-off={off || undefined}>
      <div className={styles.what}>
        <span className={styles.name}>{name}</span>
        <span className={clsx(styles.sub, mono && styles.mono)} title={title ?? sub}>
          {sub}
        </span>
      </div>
      <div className={styles.controls}>{children}</div>
    </div>
  );
}

export function McpCalm({
  resolved,
  query,
  onToggle,
  openSettings,
}: {
  resolved: ResolvedSessionMcp;
  query: string;
  onToggle: (item: Pick<SessionMcpItem, "name" | "defaultEnabled">, on: boolean) => void;
  openSettings: (page?: string) => void;
}) {
  const tx = useTx();
  const q = query.trim().toLowerCase();
  const shows = (...words: (string | undefined)[]) => !q || words.some((w) => (w ?? "").toLowerCase().includes(q));
  const command = (i: SessionMcpItem) =>
    i.server
      ? i.server.transport === "stdio"
        ? [i.server.command, ...i.server.args].filter(Boolean).join(" ")
        : (i.server.url ?? "")
      : "";
  const engine = resolved.workspace.find((i) => i.name === ENGINE_SERVER);
  const folder = resolved.workspace.filter((i) => i !== engine && shows(i.name, command(i)));
  const everywhere = resolved.user.filter((i) => shows(i.name, command(i)));
  const native = resolved.nativeCli.filter((i) => shows(i.name, i.sourceLabel));
  const editor = shows(tx("the editor"), tx("The editor's own tools"));
  const switchOf = (item: SessionMcpItem) =>
    item.lockedReason === "unapproved" ? (
      <button type="button" className={styles.link} onClick={() => openSettings()}>
        {tx("Approve…")}
      </button>
    ) : (
      <Switch
        on={item.enabled}
        label={tx`Use ${item.name} in this conversation`}
        onChange={(on) => onToggle(item, on)}
      />
    );
  const overridden = (item: { overridden: boolean }) => (item.overridden ? ` · ${tx("this conversation only")}` : "");
  const group = (label: string, rows: React.ReactNode) => (
    <div className={styles.group} role="group" aria-label={label}>
      <div className={styles.head}>{label}</div>
      {rows}
    </div>
  );
  const nativeRow = (item: NativeCliMcpItem) => (
    <Row
      key={`${item.sourceId}::${item.name}`}
      name={item.name}
      sub={tx`from ${item.sourceLabel}` + overridden(item)}
      title={item.sourcePath}
      off={!item.enabled}
    >
      <Switch
        on={item.enabled}
        label={tx`Use ${item.name} in this conversation`}
        onChange={(on) => onToggle(item, on)}
      />
    </Row>
  );
  const nothing = !(engine && shows(engine.name)) && !editor && !folder.length && !everywhere.length && !native.length;
  return (
    <div className={styles.calm} data-testid="mcp-calm">
      {engine &&
        shows(engine.name, command(engine)) &&
        group(
          tx("The engine"),
          <Row
            name={engine.name}
            sub={engineServerWords(engine, tx) + overridden(engine)}
            title={command(engine)}
            off={!engine.enabled}
          >
            {switchOf(engine)}
          </Row>,
        )}
      {editor &&
        group(
          tx("The editor"),
          <Row
            name={tx("the editor")}
            sub={tx("The editor's own tools") + overridden(resolved.ide)}
            off={!resolved.ide.enabled}
          >
            {resolved.ide.lockedReason === "ideDisabled" ? (
              <button type="button" className={styles.link} onClick={() => openSettings(IDE_MCP_SETTINGS_PAGE)}>
                {tx("Off in Settings")}
              </button>
            ) : (
              <Switch
                on={resolved.ide.enabled}
                label={tx("Use the editor's own tools in this conversation")}
                onChange={(on) => onToggle(resolved.ide, on)}
              />
            )}
          </Row>,
        )}
      {folder.length > 0 &&
        group(
          tx("This game's folder"),
          folder.map((item) => (
            <Row key={item.name} name={item.name} sub={command(item) + overridden(item)} mono off={!item.enabled}>
              {switchOf(item)}
            </Row>
          )),
        )}
      {everywhere.length > 0 &&
        group(
          tx("Every project"),
          everywhere.map((item) => (
            <Row key={item.name} name={item.name} sub={command(item) + overridden(item)} mono off={!item.enabled}>
              {switchOf(item)}
            </Row>
          )),
        )}
      {native.length > 0 && group(tx("From the agents' own settings"), native.map(nativeRow))}
      {nothing && <p className={styles.none}>{tx("No server by that name.")}</p>}
    </div>
  );
}
