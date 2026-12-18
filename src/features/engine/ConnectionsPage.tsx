/**
 * Settings › Connections: what the editor and its agents can ask to make pictures, sheets and
 * sounds, a section a sort and a quiet row a connection: its mark, its name, what it makes, and
 * one line of how it reaches the editor, when it asks and what it costs. The editor's own stub
 * (a debug build only: fixture files chosen by seed, at no cost; "Try it" shows what it answers);
 * the real services, off behind the real-service switch (off until the owner turns it on, and
 * with no client in this version, so nothing is sent either way), asking every time, with what
 * this game has spent, and why they are off said once for them all; tools on this computer
 * reached over MCP on their standard streams, each asked what it offers (`tools/list`) before it
 * is added; and Blender, which asks every time and is not called. No key is kept.
 */
import { useEffect, useId, useState } from "react";
import { commands, type Connection, type Connections, type McpTool } from "@/bindings";
import { tx, useTx } from "@/platform/i18n";
import { call } from "@/platform/ipc";
import { Button, Checkbox, Input, T } from "@/ui";
import { Mark } from "@/platform/Mark";
import { initial } from "./connectionTile";
import { MARKS, markKey } from "./providerMarks";
import styles from "./ConnectionsPage.module.css";

const errorOf = (e: unknown) =>
  e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);

export function ConnectionsPage() {
  const t = useTx();
  const [list, setList] = useState<Connections | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const read = () =>
    call(commands.connectionsList()).then(
      (got) => {
        setList(got);
        setProblem(null);
      },
      (e: unknown) => setProblem(errorOf(e)),
    );
  useEffect(() => {
    void read();
  }, []);
  const all = list?.connections ?? [];
  const file = list?.file ?? "";
  const stub = all.filter((c) => c.sort === "stub");
  const services = all.filter((c) => c.sort === "service");
  const mcp = all.filter((c) => c.sort === "mcp" || c.sort === "local");
  const real = list?.real ?? false;
  const spent = list?.spent ?? "0.00";
  // Why the services are off, said once over them when it is the same for each.
  const first = services[0]?.off ?? null;
  const shared = first && services.every((c) => c.off === first) ? first : null;
  const turn = async (on: boolean) => {
    try {
      await call(commands.connectionsReal(on));
      await read();
    } catch (e) {
      setProblem(errorOf(e));
    }
  };
  return (
    <div className={styles.page} data-testid="connections">
      <p className={styles.intro}>
        {t(
          "What the editor and its agents can ask for pictures, sheets and sounds. No key is kept, and everything else works without any of them.",
        )}
      </p>
      {problem && <p className={styles.problem}>{problem}</p>}

      {stub.length > 0 && (
        <section className={styles.section} aria-label={t("The editor's own")}>
          <h3 className={styles.group}>{t("The editor's own")}</h3>
          <div className={styles.list} role="list">
            {stub.map((c) => (
              <Row key={c.id} connection={c} />
            ))}
          </div>
        </section>
      )}
      {list && stub.length === 0 && (
        <p className={styles.none}>
          {t("This build has no stub: files are made only through a connection set up here.")}
        </p>
      )}

      <section className={styles.section} aria-label={t("Services")}>
        <h3 className={styles.group}>{t("Services")}</h3>
        <div className={styles.real} data-testid="connections-real" data-on={real || undefined}>
          <Checkbox
            checked={real}
            onChange={(on) => void turn(on)}
            label={<b>{t("Real services")}</b>}
            aria-label={t("Real services")}
          />
          <span className={styles.state}>{real ? t("turned on") : t("turned off")}</span>
          <p className={styles.words}>
            {t(
              "Nothing is sent until you turn this on. On, an ask sends its words and the Like picture shown with it, to the service you choose, at the price that service states, and the service asks you first every time. Only the owner turns this on.",
            )}
          </p>
          <p className={styles.words} data-quiet="">
            {t("This version of the editor has no client for any service: on or off, nothing is sent.")}{" "}
            <span data-testid="connections-spent">{t`This game has spent ${spent} through services.`}</span>
          </p>
        </div>
        {services.length > 0 && (
          <div className={styles.list} role="list">
            {services.map((c) => (
              <Row key={c.id} connection={c} quietOff={shared !== null} />
            ))}
          </div>
        )}
        {shared && (
          <p className={styles.note} data-testid="services-off">
            {t(shared)}
          </p>
        )}
      </section>

      <section className={styles.section} aria-label={t("Tools on this computer, over MCP")}>
        <h3 className={styles.group}>{t("Tools on this computer, over MCP")}</h3>
        <div className={styles.list} role="list">
          {mcp.map((c) => (
            <Row key={c.id} connection={c} />
          ))}
          {mcp.length === 0 && <p className={styles.none}>{t("None added yet.")}</p>}
          <AddMcp onAdded={() => void read()} />
        </div>
      </section>

      {list && (
        <p className={styles.where} data-testid="connections-file">
          {t`${file} · no key is ever kept here`}
        </p>
      )}
    </div>
  );
}

/** A connection's mark: the editor's own for the stub, a service's or tool's own, else its first letter. */
function ConnectionMark({ connection: c }: { connection: Connection }) {
  if (c.sort === "stub") return <Mark size={14} />;
  const mark = MARKS[markKey(c.id, c.name)];
  if (!mark) return <span className={styles.letter}>{initial(c.name)}</span>;
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" fillRule={mark.evenOdd ? "evenodd" : undefined}>
      {mark.paths.map((d) => (
        <path key={d} d={d} clipRule={mark.evenOdd ? "evenodd" : undefined} />
      ))}
    </svg>
  );
}

function Row({ connection: c, quietOff = false }: { connection: Connection; quietOff?: boolean }) {
  const t = useTx();
  const [tried, setTried] = useState<{ text: string; ok: boolean } | null>(null);
  const [seed, setSeed] = useState(0);
  const kind = c.makes[0];
  const tryIt = async () => {
    if (!kind) return;
    try {
      const said = await call(commands.connectionTry(kind, seed));
      const name = said.name;
      const cost = said.cost;
      setTried({ text: t`${name} · seed ${seed} · ${cost}`, ok: true });
    } catch (e) {
      setTried({ text: errorOf(e), ok: false });
    }
    setSeed(seed + 1);
  };
  const makes = c.sort === "mcp" ? c.tools.join(", ") : c.makes.join(", ");
  const [refused, setRefused] = useState<string | null>(null);
  const ask = async () => {
    try {
      await call(commands.connectionRealAsk(c.name));
    } catch (e) {
      setRefused(errorOf(e));
    }
  };
  // Said under the row: a refusal of this ask, or why it is off when that is its own.
  const why = refused ?? (c.off && !quietOff ? t(c.off) : null);
  const details = [t(c.reaches), c.asks === "every time" ? t("asks you every time") : t("never asks"), c.costs];
  return (
    <div className={styles.row} role="listitem" data-connection={c.id} data-off={c.on ? undefined : ""}>
      <span className={styles.tile} aria-hidden="true">
        <ConnectionMark connection={c} />
      </span>
      <div className={styles.main}>
        <div className={styles.title}>
          <b>{c.name}</b>
          {!c.on && <span className={styles.off}>{t("off")}</span>}
          <span className={styles.makes}>{makes || t("offers nothing yet")}</span>
        </div>
        <div className={styles.details}>{details.join(" · ")}</div>
        {why && (
          <p className={styles.offWhy} data-testid="connection-off">
            {why}
          </p>
        )}
        {tried && (
          <p className={styles.tried} data-ok={tried.ok} role="status">
            {tried.text}
          </p>
        )}
      </div>
      <span className={styles.act}>
        {c.sort === "stub" && (
          <Button onClick={() => void tryIt()}>
            <T>Try it</T>
          </Button>
        )}
        {c.sort === "service" && (
          <Button onClick={() => void ask()}>
            <T>Ask</T>
          </Button>
        )}
      </span>
    </div>
  );
}

/** Add an MCP server: its name and the command that starts it; asked what it offers first. */
function AddMcp({ onAdded }: { onAdded: () => void }) {
  const t = useTx();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [tools, setTools] = useState<McpTool[] | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const nameId = useId();
  const commandId = useId();
  const words = command.trim().split(/\s+/).filter(Boolean);
  const offered = (tools ?? []).map((tool) => tool.name).join(", ");
  const ask = async () => {
    setSaid(null);
    setTools(null);
    try {
      setTools(await call(commands.connectionMcpTools(words[0] ?? "", words.slice(1))));
    } catch (e) {
      setSaid(errorOf(e));
    }
  };
  const add = async () => {
    try {
      await call(commands.connectionMcpAdd(name.trim(), words[0] ?? "", words.slice(1)));
      setOpen(false);
      setName("");
      setCommand("");
      setTools(null);
      onAdded();
    } catch (e) {
      setSaid(errorOf(e));
    }
  };
  if (!open)
    return (
      <div className={styles.add}>
        <Button onClick={() => setOpen(true)}>
          <T>Add an MCP server</T>
        </Button>
        <span className={styles.none}>
          {t("A tool on this computer joins by the command that starts it; it is asked what it offers first.")}
        </span>
      </div>
    );
  return (
    <div className={styles.form} role="group" aria-label={t("Add an MCP server")}>
      <label htmlFor={nameId}>{t("Name")}</label>
      <Input id={nameId} value={name} onChange={(e) => setName(e.target.value)} />
      <label htmlFor={commandId}>{t("Command")}</label>
      <Input id={commandId} mono value={command} onChange={(e) => setCommand(e.target.value)} />
      <div className={styles.formActs}>
        <Button disabled={!words.length} onClick={() => void ask()}>
          <T>Ask what it offers</T>
        </Button>
        <Button disabled={!tools?.length || !name.trim()} onClick={() => void add()}>
          <T>Add</T>
        </Button>
        <Button onClick={() => setOpen(false)}>
          <T>Cancel</T>
        </Button>
      </div>
      {tools && (
        <p className={styles.offers} role="status">
          {tools.length === 0 ? tx("It offers no tools.") : t`It offers ${offered}`}
        </p>
      )}
      {said && (
        <p className={styles.problem} role="alert">
          {said}
        </p>
      )}
    </div>
  );
}
