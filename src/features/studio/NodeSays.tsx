/**
 * A node of the game's interface in the Inspector (rest frame 7), in place of a thing's parts:
 * whether it has the game's focus and what moves and uses it, then its Node (its box as the
 * engine lays it out, whether keys reach it, where the focus goes up and down, what back sends),
 * then what makes it a control (a button's words, what it sends, whether it is off; a slider's
 * value and range; a toggle), then the interface's theme. The box and the focus are the
 * engine's answer (`ui.tree`); every other row is a field of the node's parts as the engine
 * reads them (`world.get`), set through the same door as any field; the actions and the theme
 * are what the project file writes in `[ui]`. Nothing for a thing that is no node.
 */
import { useEffect, type ReactNode } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import type { UiNode } from "./door";
import { readTables, useGame } from "./gameSaid";
import { Field, typeOf } from "./InspectorField";
import { PairRow } from "./InspectorPart";
import { Choice } from "./PartLook";
import { reachOf } from "./partRows";
import { showPart, usePartFolds } from "./parts";
import { useStudio } from "./store";
import { CONTROLS, hasFocus, mayFocus, nodeName, useUi } from "./uiTree";
import own from "./NodeSays.module.css";
import look from "./PartLook.module.css";
import styles from "./Studio.module.css";

/** A number of the layout as a person reads it: no tail of float noise. */
const plain = (n: number) => String(Number(n.toFixed(2)));

/** The interface's node for a thing, when it is one. */
export function useNode(entity: string | null): UiNode | null {
  return useUi((s) => (entity === null ? null : (s.tree?.nodes.find((n) => n.entity === entity) ?? null)));
}

export function NodeSays({ entity }: { entity: string }) {
  const tx = useTx();
  const tree = useUi((s) => s.tree);
  const node = useNode(entity);
  const values = useStudio((s) => s.values);
  const components = useStudio((s) => s.components);
  const project = useStudio((s) => s.project);
  const ui = useGame((s) => s.tables?.ui ?? null);
  // The project file says which actions move the focus and use a node, and the theme: read as
  // it is on disk when a node is shown.
  useEffect(() => {
    if (project) void readTables(project);
  }, [project]);
  if (!tree || !node) return null;
  const has = (component: string, name: string) =>
    values.some((c) => c.component === component && c.fields.some((f) => f.name === name));
  const field = (component: string, name: string, title: string, why = false) => {
    const value = values.find((c) => c.component === component)?.fields.find((f) => f.name === name)?.value;
    if (!value) return null;
    const declared = components.find((c) => c.name === component)?.fields.find((f) => f.name === name);
    return (
      <Field
        key={`${component}.${name}`}
        component={component}
        name={name}
        value={value}
        ty={declared?.ty ?? typeOf(value)}
        role={declared?.role ?? null}
        range={declared?.range ?? reachOf(component, name)}
        layout="row"
        title={title}
        quiet={!why}
      />
    );
  };
  const pair = (component: string, title: string, names: [string, string], marks: [string, string]) =>
    names.every((name) => has(component, name)) ? (
      <PairRow key={`${component}.${title}`} component={component} title={title} names={names} quiet>
        {names.map((name, i) => {
          const value = values.find((c) => c.component === component)!.fields.find((f) => f.name === name)!.value;
          return (
            <Field
              key={name}
              component={component}
              name={name}
              value={value}
              ty={typeOf(value)}
              role={null}
              range={reachOf(component, name)}
              layout="inPair"
              mark={marks[i]}
            />
          );
        })}
      </PairRow>
    ) : null;
  const names = tree.nodes.filter((n) => n.entity !== node.entity && mayFocus(n)).map(nodeName);
  const control = CONTROLS[node.kind];
  return (
    <>
      <FocusLine node={node} focused={hasFocus(tree, node)} keys={ui?.keys ?? null} />
      <Section component="Node">
        <div className={styles.kv} data-says="box">
          <span className={styles.kvName} title={tx("Its middle and its size, in the frame's units")}>
            {tx("Box")}
          </span>
          <output className={look.reading}>
            {`${plain(node.x)}, ${plain(node.y)} · ${plain(node.w)} × ${plain(node.h)}`}
          </output>
          <span />
        </div>
        {field("Node", "focus", tx("Focus"))}
        {has("Node", "up") && <Neighbour way="up" title={tx("Up")} among={names} />}
        {has("Node", "down") && <Neighbour way="down" title={tx("Down")} among={names} />}
        {field("Node", "back", tx("Back"))}
      </Section>
      {control === "Button" && (
        <Section component="Button">
          {field("Text", "text", tx("Text"))}
          {field("Button", "event", tx("Sends"))}
          {field("Button", "off", tx("Off"))}
        </Section>
      )}
      {(control === "Slider" || control === "Bar") && (
        <Section component={control}>
          {field(control, "value", tx("Value"), true)}
          {pair(control, tx("Range"), ["min", "max"], ["min", "max"])}
          {control === "Slider" && field("Slider", "step", tx("Step"))}
        </Section>
      )}
      {control === "Toggle" && <Section component="Toggle">{field("Toggle", "on", tx("On"), true)}</Section>}
      {control === "Choice" && (
        <Section component="Choice">
          {field("Choice", "options", tx("Options"))}
          {field("Choice", "index", tx("Chosen"), true)}
        </Section>
      )}
      {!control && node.text !== null && <Section component="Text">{field("Text", "text", tx("Text"))}</Section>}
      {ui && ui.theme.length > 0 && <Theme theme={ui.theme} />}
    </>
  );
}

/**
 * The line over the node's parts: it has the focus, and the actions that move it and use it as
 * the project file names them; or a press that gives it the focus; or why it can have none.
 */
function FocusLine({ node, focused, keys }: { node: UiNode; focused: boolean; keys: Record<string, string> | null }) {
  const tx = useTx();
  if (focused) {
    const [across, along] = [keys?.x ?? "", keys?.y ?? ""];
    const axis = across || along;
    const moves = across && along ? tx`${across} and ${along} move it` : axis ? tx`${axis} moves it` : "";
    const accept = keys?.accept ?? "";
    const uses = accept ? tx`${accept} uses it` : "";
    const how = [moves, uses].filter(Boolean).join(", ");
    return (
      <div className={own.line} data-testid="studio-node-focus">
        <Icon name="okc" small className={own.ok} />
        <span>{how ? tx`Has the focus · ${how}` : tx("Has the focus")}</span>
      </div>
    );
  }
  return (
    <div className={own.line} data-testid="studio-node-focus">
      <span>
        {mayFocus(node)
          ? tx("Not the focus")
          : node.kind === "box"
            ? tx("A box takes no focus")
            : !node.shown
              ? tx("No focus while it is hidden")
              : tx("No focus while it is off")}
      </span>
      {mayFocus(node) && (
        <button
          type="button"
          className={own.go}
          onClick={() => void executeAction("studio.ui.focus", { entity: node.entity })}
        >
          {tx("Give it the focus")}
        </button>
      )}
    </div>
  );
}

/** A part's head, open at rest as the frame has it, that folds what is under it. */
function Section({ component, children }: { component: string; children: ReactNode }) {
  const open = usePartFolds((s) => s.chosen[component] ?? true);
  return (
    <section className={clsx(styles.part, look.endOf)} aria-label={component}>
      <div className={styles.partHead}>
        <button
          type="button"
          className={clsx(styles.partFold, look.fold)}
          aria-expanded={open}
          onClick={() => showPart(component, !open)}
        >
          <Icon name={open ? "cd" : "cr"} className={styles.partChevron} />
          {component}
        </button>
      </div>
      {open && <div className={styles.partBody}>{children}</div>}
    </section>
  );
}

/** Where the focus goes from it going up or down: a node by name, or, left empty, where the rules say. */
function Neighbour({ way, title, among }: { way: "up" | "down"; title: string; among: string[] }) {
  const tx = useTx();
  const held = useStudio((s) => {
    const value = s.values.find((c) => c.component === "Node")?.fields.find((f) => f.name === way)?.value;
    return value?.kind === "text" ? (value.value ?? "") : "";
  });
  const rules = tx("the rules say");
  const choices = [rules, ...among, ...(held && !among.includes(held) ? [held] : [])];
  return (
    <div className={styles.kv} data-row={way}>
      <span className={styles.kvName}>{title}</span>
      <span className={styles.kvValue}>
        <Choice
          label={tx`Node ${way}`}
          value={held || rules}
          choices={choices}
          changed={false}
          onPick={(picked) =>
            void executeAction("studio.setField", {
              component: "Node",
              field: way,
              value: { kind: "text", value: picked === rules ? "" : picked },
            })
          }
        />
      </span>
      <span />
    </div>
  );
}

/** The colours `[ui.theme]` writes, folded to one line as the frame draws it. */
function Theme({ theme }: { theme: [string, string][] }) {
  const tx = useTx();
  const open = usePartFolds((s) => s.chosen.Theme ?? false);
  return (
    <section className={clsx(styles.part, look.endOf)} aria-label={tx("Theme")}>
      <div className={styles.partHead}>
        <button
          type="button"
          className={clsx(styles.partFold, look.fold)}
          aria-expanded={open}
          onClick={() => showPart("Theme", !open)}
        >
          <Icon name={open ? "cd" : "cr"} className={styles.partChevron} />
          {tx("Theme")}
        </button>
        {!open && <span className={styles.partSum}>{theme.map(([k, v]) => `${k} ${v}`).join(" · ")}</span>}
      </div>
      {open && (
        <div className={styles.partBody}>
          {theme.map(([key, value]) => (
            <div key={key} className={styles.kv}>
              <span className={styles.kvName}>{key}</span>
              <output className={look.reading}>{value}</output>
              <span />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
