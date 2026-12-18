/**
 * The stubbed door for a game's files, over the folder `openCode` gives the game: where a file
 * is named (`project.refs`), a file renamed (dry, forced, done), a rename taken back and made
 * again, a file removed, and the step of files the editor notes before a removal. Each answer
 * and each refusal is worded as engine r185 gave it for the same question of a game laid out
 * the same way (recorded with `frost serve`), over the stub's own texts.
 */
import type { Page } from "@playwright/test";

export async function stubGameFileDoor(page: Page, how: { older?: boolean } = {}) {
  await page.evaluate(
    ({ older }) => {
      const h = window.__ipc.handlers;
      const root = "/dev/acme-api";
      const PROJECT = "game.toml";
      const {
        __codeTexts: texts,
        __codeFolders: folders,
        __codeDocs: docs,
      } = window as unknown as {
        __codeTexts: Record<string, string>;
        __codeFolders: Record<string, string[]>;
        /** The editor's documents, by full path: they hold the same text as the files. */
        __codeDocs: Map<string, string>;
      };
      if (older) {
        // An engine from before these commands: it has no such command, for each.
        for (const [command, method] of [
          ["engine_project_refs", "project.refs"],
          ["engine_project_remove", "project.remove"],
          ["engine_project_rename", "project.rename"],
          ["engine_project_undo", "project.undo"],
          ["engine_project_redo", "project.redo"],
        ] as const) {
          h[command] = () => {
            throw { kind: "protocol", message: `E0412: there is no command or method named "${method}".` };
          };
        }
        return;
      }
      const refuse = (message: string): never => {
        throw { kind: "protocol", message, detail: null };
      };
      const split = (path: string) => {
        const cut = path.lastIndexOf("/");
        return { folder: cut < 0 ? "" : path.slice(0, cut), name: path.slice(cut + 1) };
      };
      const there = (path: string) => {
        const { folder, name } = split(path);
        return (folders[folder]?.includes(name) ?? false) && !folders[path];
      };
      const drop = (path: string) => {
        const { folder, name } = split(path);
        folders[folder] = (folders[folder] ?? []).filter((one) => one !== name);
        delete texts[path];
        docs.delete(`${root}/${path}`);
      };
      const put = (path: string, text: string | undefined) => {
        const { folder, name } = split(path);
        if (!folders[folder]) {
          folders[folder] = [];
          if (!folders[""]!.includes(folder)) folders[""]!.push(folder);
        }
        if (!folders[folder]!.includes(name)) folders[folder]!.push(name);
        if (text === undefined) return;
        texts[path] = text;
        docs.set(`${root}/${path}`, text);
      };
      const changed = () => window.__ipc.emit({ type: "fsChanged", created: [], modified: [], removed: [] });
      // The files the engine reads as text, in its order: the project file, the scenes, the scripts.
      const read = () => {
        const names = Object.keys(texts);
        return [
          PROJECT,
          ...names.filter((name) => name.endsWith(".toml") && name !== PROJECT),
          ...names.filter((name) => name.endsWith(".luau")),
        ];
      };
      // A script's `library` call whose argument is not one plain string: the file is made as the
      // script runs, and the engine lists the call for every Luau file (not for a sound or a picture).
      const MADE = /\blibrary\(\s*(?!"[^"]*"\s*[,)])/;
      type Ref = { path: string; line: number; column: number; text: string; followed: boolean };
      const refsOf = (file: string): Ref[] => {
        const refs: Ref[] = [];
        for (const path of read()) {
          (texts[path] ?? "").split("\n").forEach((text, i) => {
            const at = text.indexOf(`"${file}"`);
            if (at >= 0) refs.push({ path, line: i + 1, column: at + 2, text: text.trim(), followed: true });
            const made = path.endsWith(".luau") && file.endsWith(".luau") ? MADE.exec(text) : null;
            if (made) {
              const column = made.index + made[0].length + 1;
              refs.push({ path, line: i + 1, column, text: text.trim(), followed: false });
            }
          });
        }
        return refs;
      };
      const noFile = (method: string, file: string) =>
        refuse(`E0413: ${method}: there is no file "${file}" in the game's folder.`);
      h.engine_project_refs = ({ file }) => {
        if (!there(file as string)) noFile("project.refs", file as string);
        return { file, refs: refsOf(file as string), read: "text", columns: "utf16" };
      };

      const ending = (path: string) => path.slice(path.lastIndexOf("."));
      /** The renames made, each with the texts it wrote over as they were. */
      const made: { change: number; from: string; to: string; was: Record<string, string>; undone: boolean }[] = [];
      const move = (from: string, to: string) => {
        const text = texts[from];
        drop(from);
        put(to, text);
      };
      h.engine_project_rename = ({ from, to, dry, force }) => {
        const [a, b] = [from as string, to as string];
        if (!there(a))
          refuse(
            `E0464: there is no file "${a}" in the game's folder. project.refs and assets.sources name the files there are.`,
          );
        if (a === PROJECT) {
          refuse(
            `E0468: "${a}" is the game's project file, which the session and every saved test are read by: it is not renamed from inside the game. Close the game, rename it and its \`.frost/accepted\` folder by hand, and write the new name in each saved test's \`test_of\`.`,
          );
        }
        if (!b.split("/").every((part) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(part))) {
          refuse(
            `E0465: \`to\` "${b}" is not a name every system and every file of the game can write: each part is letters, digits, \`-\`, \`_\` and \`.\`, and does not start with \`.\`. Name a file inside the game's folder by its path from the project file, like "art/hero.png".`,
          );
        }
        if (ending(a) !== ending(b)) {
          refuse(
            `E0466: "${a}" ends in \`${ending(a)}\` and "${b}" in \`${ending(b)}\`: the engine reads a file by its ending, and a rename changes no file's contents. Give \`to\` the ending \`${ending(a)}\`; to make another kind of file, convert it and use project.remove on the old one.`,
          );
        }
        if (there(b)) {
          refuse(
            `E0463: a file "${b}" is there already, and a rename writes over nothing. Choose another name, or take that file away first (project.remove).`,
          );
        }
        const refs = refsOf(a);
        const places = refs.filter((ref) => !ref.followed);
        if (places.length > 0 && !force) {
          const named = places.map((ref) => `${ref.path}:${ref.line} (a name made as the script runs)`).join(", ");
          refuse(
            `E0467: nothing was renamed: "${a}" is named where the name cannot be written over: ${named}. Write the name there so that it can be (a plain string), or send \`force: true\` to rename the file and have these answered as \`left\`, for you to change by hand.`,
          );
        }
        const rewrote = refs
          .filter((ref) => ref.followed)
          .sort((x, y) => x.path.localeCompare(y.path) || x.line - y.line)
          .map((ref) => ({ file: ref.path, line: ref.line, was: a, now: b }));
        const left = places.map((ref) => ({
          file: ref.path,
          line: ref.line,
          text: ref.text,
          why: "a name made as the script runs",
        }));
        const answer = { from: a, to: b, rewrote, left, moved: [{ from: a, to: b }] };
        if (dry) return { ...answer, change: null, dry: true, reloaded: false, problem: null };
        const was: Record<string, string> = {};
        for (const one of rewrote) {
          was[one.file] ??= texts[one.file]!;
          texts[one.file] = texts[one.file]!.split(`"${a}"`).join(`"${b}"`);
          docs.set(`${root}/${one.file}`, texts[one.file]!);
        }
        move(a, b);
        const change = made.length + 1;
        made.push({ change, from: a, to: b, was, undone: false });
        // A place left naming the old file: the game no longer loads, and runs on as it was.
        const lost = left.length > 0 && a.endsWith(".luau");
        if (!lost) window.__studio.step = 0;
        changed();
        return {
          ...answer,
          change,
          dry: false,
          reloaded: !lost,
          problem: lost
            ? `E0302 ${left[0]!.file} line ${left[0]!.line}: there is no library named "${a}". The project's libraries: ${b}. A library is a Luau file the project file lists under \`libraries\`, named by the path written there, or from the folder of the file that takes it in with \`./\` or \`../\`.`
            : null,
        };
      };
      const turn = (undo: boolean, asked: unknown) => {
        const one = undo ? made.findLast((m) => !m.undone) : made.find((m) => m.undone);
        if (!one || (typeof asked === "number" && asked !== one.change)) {
          const method = undo ? "project.undo" : "project.redo";
          refuse(
            `E0470: ${method} changed nothing: this session has made no change of the project's files that is not undone already: project.rename makes one, and answers its number as \`change\`.`,
          );
        }
        const { change, from, to, was } = one!;
        for (const file of Object.keys(was)) {
          const now = texts[file]!;
          texts[file] = was[file]!;
          docs.set(`${root}/${file}`, texts[file]);
          was[file] = now;
        }
        const [a, b] = undo ? [to, from] : [from, to];
        move(a, b);
        one!.undone = undo;
        window.__studio.step = 0;
        changed();
        return {
          change,
          from,
          to,
          wrote: Object.keys(was).sort(),
          moved: [{ from: a, to: b }],
          reloaded: true,
          problem: null,
        };
      };
      h.engine_project_undo = ({ change }) => turn(true, change);
      h.engine_project_redo = ({ change }) => turn(false, change);

      h.engine_project_remove = async ({ file }) => {
        const name = file as string;
        if (name === PROJECT) {
          refuse(
            `E0446: nothing was removed: \`${name}\` is the game's project file: it is not removed from inside it.`,
          );
        }
        if (!there(name)) noFile("project.remove", name);
        const refs = refsOf(name);
        // The project file's lists let a file go; everything else that names it holds it.
        const holds = refs.filter((ref) => ref.path !== PROJECT || /^scene\s*=/.test(ref.text));
        if (holds.length > 0) {
          const by = holds
            .map((ref) => `${ref.path}:${ref.line}${ref.followed ? "" : " (a name made as the script runs)"}`)
            .join(", ");
          refuse(
            `E0446: nothing was removed: \`${name}\` is named by ${by}: removing it would leave that pointing at nothing. project.refs lists each place.`,
          );
        }
        const unlisted = refs.map((ref) => ref.text.slice(0, ref.text.indexOf("=")).trim());
        const wrote: { path: string; sha256: string }[] = [];
        if (refs.length > 0) {
          texts[PROJECT] = texts[PROJECT]!.replace(`"${name}", `, "")
            .replace(`, "${name}"`, "")
            .replace(`"${name}"`, "");
          const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texts[PROJECT]));
          const sha256 = [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
          wrote.push({ path: PROJECT, sha256 });
        }
        drop(name);
        changed();
        return { file: name, project: PROJECT, unlisted, wrote };
      };

      // The game's undo stack, as the host keeps it: a step of files the editor notes before it
      // has them written (undo puts each back as it was, a file that was not there goes; redo as
      // it was after), and a rename made (undo and redo have the engine move it, as
      // \`project.undo\` and \`project.redo\` do). A number is given once; a new step drops
      // what could be redone.
      type Kept = { files: string[]; texts: Record<string, string | undefined>; there: Record<string, boolean> };
      const keep = (files: string[]): Kept => ({
        files,
        texts: Object.fromEntries(files.map((file) => [file, texts[file]])),
        there: Object.fromEntries(files.map((file) => [file, there(file)])),
      });
      const restore = (kept: Kept) => {
        for (const file of kept.files) {
          if (kept.there[file]) put(file, kept.texts[file]);
          else drop(file);
        }
      };
      type Step = {
        number: number;
        kind: "files" | "renamed";
        files: string[];
        undone: boolean;
        what: string | null;
        before?: Kept;
        after?: Kept | null;
        change?: number;
      };
      const stack: Step[] = [];
      let given = 39;
      const record = (step: Omit<Step, "number" | "undone">): Step => {
        for (let i = stack.length - 1; i >= 0; i--) if (stack[i]!.undone) stack.splice(i, 1);
        const made = { ...step, number: ++given, undone: false };
        stack.push(made);
        return made;
      };
      const nextUndo = () => stack.filter((one) => !one.undone).at(-1);
      const nextRedo = () => stack.find((one) => one.undone);
      const said = (now: Step, moved: { from: string; to: string }[] = []) => ({
        kind: now.kind,
        step: now.number,
        files: now.files,
        what: now.what,
        undo: stack.filter((one) => !one.undone).length,
        redo: stack.filter((one) => one.undone).length,
        live: false,
        problem: null,
        moved,
      });
      h.engine_files_step = ({ paths }) =>
        record({ kind: "files", files: paths as string[], what: null, before: keep(paths as string[]), after: null })
          .number;
      // What the step was for, as the editor names it (\`removed\`, \`accepted\`): said with it after.
      h.engine_step_what = ({ step: number, what }) => {
        const one = stack.find((step) => step.number === number);
        if (!one) return false;
        one.what = what as string;
        return true;
      };
      // A rename made is a step: its files are the name before, the name after and the files written over.
      const renameBefore = h.engine_project_rename!;
      h.engine_project_rename = async (args) => {
        const done = (await renameBefore(args)) as { dry: boolean; change: number | null; from: string; to: string };
        if (done.dry || done.change === null) return done;
        const wrote = Object.keys(made.find((one) => one.change === done.change)?.was ?? {});
        const step = record({
          kind: "renamed",
          files: [done.from, done.to, ...wrote],
          what: null,
          change: done.change,
        });
        return { ...done, step: step.number };
      };
      // The window's own "Take the rename back" moves the step with it when it is the next.
      const undoBefore = h.engine_project_undo!;
      const redoBefore = h.engine_project_redo!;
      h.engine_project_undo = async (args) => {
        const done = (await undoBefore(args)) as { change: number };
        const next = nextUndo();
        if (next?.kind === "renamed" && next.change === done.change) next.undone = true;
        return done;
      };
      h.engine_project_redo = async (args) => {
        const done = (await redoBefore(args)) as { change: number };
        const next = nextRedo();
        if (next?.kind === "renamed" && next.change === done.change) next.undone = false;
        return done;
      };
      const steps = h.engine_steps!;
      const undo = h.engine_trial_undo!;
      const redo = h.engine_trial_redo!;
      h.engine_steps = (args) => {
        const next = nextUndo();
        if (next) return said(next);
        return stack.length ? { ...said(stack[0]!), kind: null, step: 0, files: [], what: null } : steps(args);
      };
      const listBefore = h.engine_steps_list;
      h.engine_steps_list = (args) => {
        if (!stack.length) return listBefore ? listBefore(args) : [];
        return [
          ...stack
            .filter((one) => !one.undone)
            .reverse()
            .map((one, i) => ({
              step: one.number,
              kind: one.kind,
              files: one.files,
              what: one.what,
              undone: false,
              fromTop: i,
            })),
          ...stack
            .filter((one) => one.undone)
            .map((one, i) => ({
              step: one.number,
              kind: one.kind,
              files: one.files,
              what: one.what,
              undone: true,
              fromTop: i,
            })),
        ];
      };
      const moving = async (one: Step, back: boolean) => {
        if (one.kind === "renamed") {
          const done = (await (back ? undoBefore : redoBefore)({ change: one.change })) as {
            moved: { from: string; to: string }[];
          };
          one.undone = back;
          return said(one, done.moved);
        }
        if (back) {
          one.after = keep(one.before!.files);
          restore(one.before!);
        } else restore(one.after!);
        one.undone = back;
        changed();
        return said(one);
      };
      h.engine_trial_undo = (args) => {
        const one = nextUndo();
        return one ? moving(one, true) : undo(args);
      };
      h.engine_trial_redo = (args) => {
        const one = nextRedo();
        return one ? moving(one, false) : redo(args);
      };
    },
    { older: how.older ?? false },
  );
}
