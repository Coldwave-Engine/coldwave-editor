/**
 * The Profiler's Flame: where the steps up to the one on the rail spent their work (the
 * scripts' stacks, counted, the same in every run) or their time (the step's spans), as an
 * icicle, the roots at the top. A node in a script opens its line; any node pressed is looked
 * at on the right, with its own and its whole and, in the work tree, its lines. "Against the
 * steps before" asks the engine to compare with as many steps before them: a node that grew is
 * amber, one that shrank green, one that is new red. An engine with no flame graph says so.
 */
import { useEffect } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { ProfilerAsk } from "./profilerAsk";
import { changeOf, forgetFlame, icicle, readFlame, useFlame, type FlameNode, type FlameTree } from "./flame";
import { ProfilerModes } from "./FrameProfiler";
import { useStudio } from "./store";
import { grouped } from "./time";
import own from "./FlameGraph.module.css";
import styles from "./Surface.module.css";

type Tx = ReturnType<typeof useTx>;
/** While the game plays, the flame is read again this often. */
const READ_MS = 2000;
/** A row of the icicle, in pixels. */
const ROW = 18;
const DEEPEST = 8;

function amount(value: number, tree: FlameTree, tx: Tx): string {
  if (tree === "time") {
    const ms = value.toFixed(value >= 10 ? 1 : 3);
    return tx`${ms} ms`;
  }
  const units = Math.round(value);
  return tx`${units} units`;
}

/** Reads the flame when the view opens, after the game moves while paused, and every two seconds while it plays. */
function useFlameRead() {
  const playing = useStudio((s) => s.playing);
  const step = useStudio((s) => s.step);
  const project = useStudio((s) => s.project);
  const comparing = useFlame((s) => s.comparing);
  useEffect(() => forgetFlame, [project]);
  useEffect(() => {
    if (playing) return;
    void readFlame(useStudio.getState().step);
  }, [playing, step, project, comparing]);
  useEffect(() => {
    if (!playing) return;
    const read = () => void readFlame(useStudio.getState().step);
    read();
    const timer = setInterval(read, READ_MS);
    return () => clearInterval(timer);
  }, [playing, comparing]);
}

export function FlameView() {
  const tx = useTx();
  useFlameRead();
  const { engine, flame, problem, tree, comparing } = useFlame();
  const from = flame ? grouped(flame.from) : "";
  const to = flame ? grouped(flame.to) : "";
  return (
    <div className={styles.profiler} data-testid="studio-flame">
      <div className={styles.profilerHead}>
        <ProfilerModes />
        {flame && <b>{tx`Steps ${from}–${to}`}</b>}
        {engine === "answers" && (
          <>
            <span className={own.seg} role="group" aria-label={tx("Which tree")}>
              <button
                type="button"
                aria-pressed={tree === "work"}
                onClick={() => useFlame.setState({ tree: "work", picked: null })}
              >
                {tx("Work")}
              </button>
              <button
                type="button"
                aria-pressed={tree === "time"}
                onClick={() => useFlame.setState({ tree: "time", picked: null })}
              >
                {tx("Time")}
              </button>
            </span>
            <button
              type="button"
              className={own.toggle}
              aria-pressed={comparing}
              onClick={() => void executeAction("studio.profiler.flameCompare")}
            >
              {tx("Against the steps before")}
            </button>
          </>
        )}
        <span className={styles.profilerGrow} />
        <button
          type="button"
          className={styles.profilerClose}
          title={tx("Close")}
          aria-label={tx("Close the Profiler")}
          onClick={() => void executeAction("studio.profiler.close")}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
          </svg>
        </button>
      </div>
      {engine === "older" ? (
        <p className={`${styles.profilerSaid} ${own.pad}`} data-testid="studio-flame-older">
          {tx(
            "This engine draws no flame graph: where the scripts' work and the step's time go, node by node, comes with a newer engine. The Step view has what this one measures.",
          )}
        </p>
      ) : !flame ? (
        <p className={`${styles.profilerSaid} ${own.pad}`}>{problem ?? tx("Reading where the steps went.")}</p>
      ) : flame.steps === 0 ? (
        <p className={`${styles.profilerSaid} ${own.pad}`}>
          {tx("No step has been kept here yet: play the game, and where its steps go is drawn here.")}
        </p>
      ) : (
        <div className={styles.profilerBody}>
          <div className={styles.profilerLeft}>
            <p className={styles.profilerSentence} data-testid="studio-flame-said">
              {flame.text}
            </p>
            <Icicle nodes={flame[tree]} tree={tree} comparing={flame.against !== null} />
          </div>
          <div className={styles.profilerRight}>
            <Looked nodes={flame[tree]} tree={tree} comparing={flame.against !== null} />
          </div>
        </div>
      )}
    </div>
  );
}

function nodeLabel(node: FlameNode, tree: FlameTree, tx: Tx): string {
  const whole = amount(node.total, tree, tx);
  if (node.was === null) return tx`${node.name}: ${whole} a step`;
  const was = amount(node.was, tree, tx);
  return tx`${node.name}: ${whole} a step, ${was} before`;
}

function Icicle({ nodes, tree, comparing }: { nodes: FlameNode[]; tree: FlameTree; comparing: boolean }) {
  const tx = useTx();
  const picked = useFlame((s) => s.picked);
  const placed = icicle(nodes, DEEPEST);
  const rows = Math.max(1, ...placed.map((p) => p.depth + 1));
  return (
    <div
      className={own.icicle}
      style={{ height: rows * ROW }}
      role="group"
      aria-label={tree === "work" ? tx("The scripts' work") : tx("The step's time")}
      data-testid="studio-flame-graph"
    >
      {placed.map(({ index, node, depth, x, width }) => {
        const label = nodeLabel(node, tree, tx);
        return (
          <button
            key={index}
            type="button"
            className={own.node}
            data-tree={tree}
            data-change={(comparing && changeOf(node)) || undefined}
            data-on={picked === index || undefined}
            data-place={node.place ?? undefined}
            style={{ left: `${x * 100}%`, width: `${width * 100}%`, top: depth * ROW }}
            title={node.place ? tx`${label} · opens ${node.place}` : label}
            aria-label={label}
            onClick={() => {
              useFlame.setState({ picked: index });
              if (node.place) void executeAction("studio.profiler.openLine", node.place);
            }}
          >
            {width > 0.04 ? node.name : ""}
          </button>
        );
      })}
    </div>
  );
}

/** The node pressed, else the largest root: its whole, its own, what it took before, and its lines. */
function Looked({ nodes, tree, comparing }: { nodes: FlameNode[]; tree: FlameTree; comparing: boolean }) {
  const tx = useTx();
  const picked = useFlame((s) => s.picked);
  const flame = useFlame((s) => s.flame);
  const node = (picked !== null ? nodes[picked] : undefined) ?? icicle(nodes, 1)[0]?.node;
  if (!node) return null;
  const whole = amount(node.total, tree, tx);
  const itself = amount(node.own, tree, tx);
  return (
    <div className={own.looked} data-testid="studio-flame-node">
      <div className={styles.profilerQuiet}>{tree === "work" ? tx("Work a step") : tx("Time a step")}</div>
      <b className={own.name}>{node.name}</b>
      <div className={own.fact}>
        <span>{tx("with what it runs")}</span>
        <span>{whole}</span>
      </div>
      <div className={own.fact}>
        <span>{tx("its own")}</span>
        <span>{itself}</span>
      </div>
      {comparing && node.was !== null && (
        <div className={own.fact} data-change={changeOf(node) ?? undefined}>
          <span>{tx("the steps before")}</span>
          <span>{amount(node.was, tree, tx)}</span>
        </div>
      )}
      <span className={own.tools}>
        {node.place && (
          <button
            type="button"
            className={styles.profilerAsk}
            onClick={() => void executeAction("studio.profiler.openLine", node.place)}
          >
            {tx`Open ${node.place}`}
          </button>
        )}
        <ProfilerAsk
          label={tx`Ask the agent about ${node.name}`}
          ask={() => ({
            about: `${node.name} ${tree === "work" ? `does ${Math.round(node.total)} units of script work` : `takes ${node.total} ms`} a step${node.was !== null ? ` (${node.was} over the steps before)` : ""}. Why, and how can it do less?`,
            step: flame?.to ?? null,
            at: node.place,
            answers: [
              { asked: `profile.flame ${tree} node`, answer: node },
              { asked: "profile.flame text", answer: flame?.text ?? "" },
            ],
          })}
        />
      </span>
      {node.lines.length > 0 && (
        <>
          <div className={styles.profilerQuiet}>{tx("Its own work, by line")}</div>
          {node.lines.map((line) => (
            <button
              key={line.at}
              type="button"
              className={own.line}
              onClick={() => void executeAction("studio.profiler.openLine", line.at)}
            >
              <span>{line.at}</span>
              <span>{amount(line.own, tree, tx)}</span>
            </button>
          ))}
        </>
      )}
      <p className={styles.profilerNote}>
        {tx("Two builds compared on the same steps are drawn here once the engine gives them.")}
      </p>
    </div>
  );
}
