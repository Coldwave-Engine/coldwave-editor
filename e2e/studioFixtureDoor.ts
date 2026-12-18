/**
 * The stubbed engine's door for the numbers a game is tuned by, beside `stubGameFiles` and
 * installed by it. Each answers as the host does over the pinned engine: `engine_tuning` from
 * what `game.info` lists, what the project file's text writes and the steps numbers were set
 * at; `engine_tuning_set` with the engine's own refusals (E0415, E0435, read from the pinned
 * engine); `engine_tuning_write` by changing only the numbers' characters in the project file,
 * as one step of the undo stack that undo takes back byte for byte. And for the game's
 * interface: `ui.tree` as the pinned engine answers it (no nodes for a game with no interface)
 * and `engine_ui_focus`, which gives the focus only to a node that can have it now.
 */
import type { Page } from "@playwright/test";
import type { StudioGame } from "./studioFixtureFiles";

export async function stubTuningDoor(page: Page) {
  await page.evaluate(() => {
    const shared = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    const { studio, root, files } = shared;
    const h = window.__ipc.handlers;
    const project = `${root}/game.toml`;
    const sets = (shared.tuningSets ??= []);
    type Listed = NonNullable<StudioGame["tuning"]>[number];
    const listed = (): Listed[] =>
      (JSON.parse(h.engine_read!({ method: "game.info", params: "{}" }) as string) as { tuning?: Listed[] }).tuning ??
      [];
    // `name = 48` or `name = { value = 48, … }` under [tuning]: the number's own characters and its line.
    const NUMBER = "-?\\d[\\d_]*(?:\\.\\d+)?";
    const written = (text: string) => {
      const out: Record<string, { value: number; line: number }> = {};
      let table = "";
      text.split("\n").forEach((raw, at) => {
        const head = /^\s*\[([\w.-]+)\]/.exec(raw);
        if (head) return void (table = head[1]!);
        if (table !== "tuning") return;
        const one = new RegExp(`^\\s*([\\w-]+)\\s*=\\s*(?:\\{[^}]*?\\bvalue\\s*=\\s*)?(${NUMBER})`).exec(raw);
        if (one) out[one[1]!] = { value: Number(one[2]!.replace(/_/g, "")), line: at + 1 };
      });
      return out;
    };
    const numbers = () => {
      // The host reads the project file as it is on disk.
      let text = files[project] ?? "";
      try {
        const read = h.fs_read_text?.({ path: project });
        if (typeof read === "string") text = read;
      } catch {
        // No such file: it writes no number.
      }
      const file = written(text);
      return listed().map((t) => ({
        name: t.name,
        value: t.value,
        default: t.default,
        min: t.min,
        max: t.max,
        step: t.step,
        file: file[t.name]?.value ?? null,
        line: file[t.name]?.line ?? null,
        setAt: sets.findLast((s) => s.name === t.name)?.step ?? null,
      }));
    };
    h.engine_tuning = () => numbers();
    const refuse = (message: string) => ({ kind: "invalid", message, detail: null, data: null });
    // The engine writes a whole number without places in its sentences.
    const said = (n: number) => String(n);
    h.engine_tuning_set = ({ name, value }) => {
      const list = shared.tuning ?? [];
      const one = list.find((t) => t.name === name);
      if (!one) {
        const has = list.map((t) => t.name).sort();
        throw refuse(
          `E0415: this game has no tuning value named "${name}". It has: ${has.length ? has.join(", ") : "none"}.`,
        );
      }
      const to = value as number;
      if (one.min !== null && one.max !== null && (to < one.min || to > one.max)) {
        throw refuse(
          `E0435: the tuning value \`${name}\` cannot be ${said(to)}: it is from ${said(one.min)} to ${said(one.max)}. The project file says what it may be, under \`[tuning]\`: change \`min\` and \`max\` there, or set a value inside them. Nothing was changed.`,
        );
      }
      one.value = to;
      sets.push({ name: name as string, step: studio.step, value: to });
      return {
        name,
        value: to,
        step: studio.step,
        applies: `Now, where a script reads tuning.${name} as it uses it. Where one copied it into a variable of its own as it loaded, not until game.reset or game.seek, which load the game with the value in place.`,
      };
    };
    // "Write it": one step that holds the project file as it was.
    const done: { before: string; after: string }[] = [];
    const undone: typeof done = [];
    h.engine_tuning_write = ({ names }) => {
      const now = numbers();
      const asked = names as string[] | null;
      const unknown = asked?.find((name) => !now.some((t) => t.name === name));
      if (unknown) throw refuse(`This game has no number named ${unknown} to tune`);
      const wanted = now.filter((t) => (!asked || asked.includes(t.name)) && t.file !== t.value);
      if (wanted.length === 0) return { step: 0, file: "game.toml", wrote: [] };
      const before = files[project] ?? "";
      const lines = before.split("\n");
      for (const t of wanted) {
        if (t.line === null) {
          lines.splice(lines.findLastIndex((l) => l.trim() !== "") + 1, 0, `${t.name} = ${t.value}`);
          continue;
        }
        const at = t.line - 1;
        const was = new RegExp(`^(\\s*[\\w-]+\\s*=\\s*(?:\\{[^}]*?\\bvalue\\s*=\\s*)?)(${NUMBER})`).exec(lines[at]!)!;
        // A number written with places keeps them; a whole one stays whole when it can.
        const text = was[2]!.includes(".") && Number.isInteger(t.value) ? `${t.value}.0` : String(t.value);
        lines[at] = was[1] + text + lines[at]!.slice(was[0].length);
      }
      files[project] = lines.join("\n");
      done.push({ before, after: files[project] });
      undone.length = 0;
      const after = written(files[project]);
      return {
        step: 20 + done.length,
        file: "game.toml",
        wrote: wanted.map((t) => ({ name: t.name, was: t.file, now: t.value, line: after[t.name]?.line ?? null })),
      };
    };
    const stepsBefore = h.engine_steps!;
    h.engine_steps = (args) => {
      if (!done.length && !undone.length) return stepsBefore(args);
      return {
        kind: done.length ? "files" : null,
        step: done.length ? 20 + done.length : 0,
        files: done.length ? ["game.toml"] : [],
        undo: done.length,
        redo: undone.length,
      };
    };
    const undoBefore = h.engine_trial_undo!;
    h.engine_trial_undo = (args) => {
      const step = done.pop();
      if (!step) return undoBefore(args);
      files[project] = step.before;
      undone.push(step);
      return { kind: "files", step: 21 + done.length, files: ["game.toml"], undo: done.length, redo: undone.length };
    };
    const redoBefore = h.engine_trial_redo!;
    h.engine_trial_redo = (args) => {
      const step = undone.pop();
      if (!step) return redoBefore(args);
      files[project] = step.after;
      done.push(step);
      return { kind: "files", step: 20 + done.length, files: ["game.toml"], undo: done.length, redo: undone.length };
    };
    // The interface: read as it is laid out, and its focus given as the engine gives it.
    const readBefore = h.engine_read!;
    h.engine_read = (args) => {
      if (args.method !== "ui.tree") return readBefore(args);
      if (shared.ui === null) {
        throw { kind: "unavailable", message: 'E0412: there is no command or method named "ui.tree".' };
      }
      return JSON.stringify({ focus: null, modal: null, nodes: [], ...shared.ui, step: studio.step });
    };
    h.engine_ui_focus = ({ entity }) => {
      const ui = shared.ui;
      const node = ui?.nodes.find((n) => n.name === entity || n.entity === entity);
      if (!ui || !node) {
        throw refuse(
          `E0414: no living entity has the id or scene name "${entity}" at step ${studio.step}, in the scene ${studio.scene}. What another scene holds is there only while that scene is: game.seek plays the recording to a step. List the living ones with world.entities.`,
        );
      }
      // Inside the modal node, when one is shown: every other node is shut out.
      const within = (n: typeof node, top: string): boolean => {
        for (let at: typeof node | undefined = n; at; at = ui.nodes.find((p) => p.entity === at!.parent)) {
          if ((at.name ?? at.entity) === top) return true;
        }
        return false;
      };
      const can = node.kind !== "box" && node.shown && !node.off && (ui.modal === null || within(node, ui.modal));
      if (can) ui.focus = node.name ?? node.entity;
      return { step: studio.step, focus: ui.focus };
    };
  });
}
