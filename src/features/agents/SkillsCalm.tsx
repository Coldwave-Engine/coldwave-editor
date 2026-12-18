/**
 * The Skills popup in a game's conversation, calm, as McpCalm.tsx draws servers,
 * with one search over the game's skills and the engine's catalog (skillsEngine.ts):
 * this game's folder's skills first, each with a switch for this conversation and, where the
 * engine's files for it differ from what it wrote here, Update; then every project's and the
 * editor's plugins'; then what the engine offers that the game has not got, each with Add.
 * Searching, the groups are what is in this game and what the catalog found. No versions are
 * said: the engine keeps the bytes it wrote, not a number.
 */
import { useEffect } from "react";
import { useTx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import clsx from "clsx";
import type { AgentSkillSource } from "@/bindings";
import { Row, Switch } from "./McpCalm";
import styles from "./McpCalm.module.css";
import own from "./SkillsCalm.module.css";
import type { ResolvedSessionSkills, SessionSkillItem } from "./skillsModel";
import {
  folderOf,
  installSkill,
  readEngineSkills,
  removeSkill,
  undoAdd,
  useEngineSkills,
  type CatalogSkill,
} from "./skillsEngine";

/** Where a skill's folder is: this game's, every project's, or a plugin's. */
export function skillPlace(source: AgentSkillSource): "folder" | "everywhere" | "plugin" {
  if (source === "plugin") return "plugin";
  return source === "workspace" || source.endsWith("Workspace") ? "folder" : "everywhere";
}

/** The words of `text` the search matched, in the ink; the rest as they are. */
export function Matched({ text, q }: { text: string; q: string }) {
  const at = q ? text.toLowerCase().indexOf(q) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className={own.hit}>{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

export function SkillsCalm({
  resolved,
  query,
  onToggle,
}: {
  resolved: ResolvedSessionSkills;
  query: string;
  onToggle: (item: SessionSkillItem, on: boolean) => void;
}) {
  const tx = useTx();
  const root = useProject((s) => s.project?.root);
  const catalog = useEngineSkills((s) => s.catalog);
  const loaded = useEngineSkills((s) => s.loaded);
  const error = useEngineSkills((s) => s.error);
  const busy = useEngineSkills((s) => s.busy);
  const said = useEngineSkills((s) => s.said);
  useEffect(() => {
    void readEngineSkills();
  }, [root]);
  const q = query.trim().toLowerCase();
  const matches = (name: string, description: string) =>
    q.split(/\s+/).every((word) => `${name} ${description}`.toLowerCase().includes(word));
  const items = resolved.groups.flatMap((g) =>
    g.items
      .filter((i) => matches(i.name, i.state.skill.description))
      .map((item) => ({ item, place: skillPlace(g.source) })),
  );
  const engine = new Map((catalog ?? []).map((s) => [s.name, s]));
  const fromEngine = (item: SessionSkillItem) =>
    item.state.skill.source === "claudeWorkspace" || item.state.skill.alsoIn?.includes("claudeWorkspace");
  const offered = (catalog ?? []).filter(
    (s) => !items.some((i) => fromEngine(i.item) && i.item.name === s.name) && matches(s.name, s.description),
  );
  const install = (name: string, restoring = false) =>
    void installSkill(
      name,
      {
        done: ({ written, kept }, folder, added) =>
          [
            restoring
              ? written.length === 1
                ? tx("restored · 1 file written")
                : tx`restored · ${written.length} files written`
              : added
                ? written.length === 1
                  ? tx`added · 1 file in ${folder}`
                  : tx`added · ${written.length} files in ${folder}`
                : written.length === 1
                  ? tx("updated · 1 file written")
                  : tx`updated · ${written.length} files written`,
            kept.length ? tx`${kept.length} edited here, kept` : null,
          ]
            .filter(Boolean)
            .join(" · "),
        refused: (why) => tx`Not written: ${why}`,
      },
      restoring,
    );
  const undo = (name: string) =>
    void undoAdd(name, {
      kept: (files) => tx`${files} edited here, kept`,
      refused: (why) => tx`Not taken out: ${why}`,
    });
  const remove = (name: string) =>
    void removeSkill(name, {
      done: (files) => (files === 1 ? tx("removed · 1 file") : tx`removed · ${files} files`),
      kept: (files) => tx`${files} edited here, kept`,
      refused: (why) => tx`Not taken out: ${why}`,
    });
  const undoButton = (name: string) =>
    (said[name]?.added || said[name]?.removed) && (
      <button
        type="button"
        className={clsx(kit.btn, own.act)}
        disabled={busy !== null}
        title={said[name]?.removed ? tx("Restores the engine's files; your edits are kept") : undefined}
        onClick={() => (said[name]?.removed ? install(name, true) : undo(name))}
      >
        <Icon name="reset" small />
        {tx("Undo")}
      </button>
    );
  const removeButton = (skill: CatalogSkill) =>
    skill.status !== "new" &&
    !said[skill.name]?.added &&
    !said[skill.name]?.removed && (
      <button
        type="button"
        className={clsx(kit.btn, own.act)}
        disabled={busy !== null}
        aria-label={tx`Remove ${skill.name}`}
        title={tx("Removes the engine's files; your edits are kept")}
        onClick={() => remove(skill.name)}
      >
        {tx("Remove")}
      </button>
    );
  const groups: [string, "folder" | "everywhere" | "plugin"][] = [
    [q ? tx("In this game") : tx("This game's folder"), "folder"],
    [tx("Every project"), "everywhere"],
    [tx("The editor's plugins"), "plugin"],
  ];
  const localRow = (item: SessionSkillItem, place: string) => {
    const mine = fromEngine(item) ? engine.get(item.name) : undefined;
    const result = mine ? said[item.name] : undefined;
    const status = result
      ? result.line
      : mine?.status === "newer"
        ? tx("newer in the engine")
        : mine?.status === "edited"
          ? tx("edited here")
          : null;
    return (
      <Row
        key={`${place}:${item.name}`}
        name={<Matched text={item.name} q={q} />}
        sub={
          [status, item.state.skill.description, item.overridden ? tx("this conversation only") : null]
            .filter(Boolean)
            .join(" · ") || ""
        }
        title={item.state.skill.path}
        off={item.mode === "off"}
      >
        {place === "folder" && !item.locked && mine?.status === "newer" && (
          <button
            type="button"
            className={clsx(kit.btn, own.act)}
            disabled={busy !== null}
            title={tx("Writes the engine's files for it, over those still as it wrote them; your edits are kept")}
            onClick={() => install(item.name)}
          >
            {busy === item.name ? tx("Updating…") : tx("Update")}
          </button>
        )}
        {mine && !item.locked && removeButton(mine)}
        {mine && !item.locked && undoButton(item.name)}
        {item.locked ? (
          <span className={styles.sub}>{tx("Off: this folder is not trusted")}</span>
        ) : (
          <Switch
            on={item.mode !== "off"}
            label={tx`Use ${item.name} in this conversation`}
            onChange={(on) => onToggle(item, on)}
          />
        )}
      </Row>
    );
  };
  const offeredRow = (skill: CatalogSkill) => {
    const result = said[skill.name];
    const folder = folderOf(skill.files);
    return (
      <Row
        key={`engine:${skill.name}`}
        name={<Matched text={skill.name} q={q} />}
        sub={result ? result.line : q && folder ? tx`the engine · writes ${folder}` : skill.description}
        title={skill.files.join("\n")}
      >
        {undoButton(skill.name)}
        {removeButton(skill)}
        {(skill.status === "newer" || (skill.status === "new" && !result?.added && !result?.removed)) && (
          <button
            type="button"
            className={clsx(kit.btn, own.act)}
            disabled={busy !== null}
            aria-label={skill.status === "newer" ? tx`Update ${skill.name}` : tx`Add ${skill.name}`}
            onClick={() => install(skill.name)}
          >
            <Icon name="plus" small />
            {skill.status === "newer"
              ? busy === skill.name
                ? tx("Updating…")
                : tx("Update")
              : busy === skill.name
                ? tx("Adding…")
                : tx("Add")}
          </button>
        )}
      </Row>
    );
  };
  const nothing = items.length === 0 && offered.length === 0;
  return (
    <div className={styles.calm} data-testid="skills-calm">
      {groups.map(([label, place]) => {
        const rows = items.filter((i) => i.place === place);
        if (!rows.length) return null;
        return (
          <div key={place} className={styles.group} role="group" aria-label={label}>
            <div className={clsx(styles.head, own.head)}>
              <span>{label}</span>
              <span className={own.count}>{rows.length}</span>
            </div>
            {rows.map(({ item }) => localRow(item, place))}
          </div>
        );
      })}
      {offered.length > 0 && (
        <div className={styles.group} role="group" aria-label={q ? tx("The catalog") : tx("The engine offers")}>
          <div className={clsx(styles.head, own.head)}>
            <span>{q ? tx("The catalog") : tx("The engine offers")}</span>
            <span className={own.count}>{q ? tx`${offered.length} found` : null}</span>
          </div>
          {offered.map(offeredRow)}
        </div>
      )}
      {nothing && (
        <p className={styles.none}>
          {resolved.totalCount === 0 && !catalog?.length ? tx("No skills yet.") : tx("No skill by that name.")}
        </p>
      )}
      {loaded && !catalog ? (
        <p className={own.searched}>
          {error
            ? tx`Could not read the engine's skills: ${error}`
            : tx("This engine does not list skills. Showing this game's skills.")}
        </p>
      ) : (
        q && (
          <p className={own.searched}>
            {catalog ? tx("Searched this game and the engine's skills.") : tx("Searched this game's skills.")}
          </p>
        )
      )}
    </div>
  );
}
