/**
 * The text of the stubbed game's files on trial, as the host answers it (`engine_trial_text`,
 * `engine_trial_counts`): the kept text and the one on disk, a side null where the file is
 * not there, and the lines put in and taken out as a line diff counts them; no text and no
 * counts for a file that is not text. Only files on trial are answered, in path order. And the
 * host's decisions about files (some put back, some kept, all of them) as steps of one undo stack.
 */
import type { Page } from "@playwright/test";

export interface TrialFile {
  kind: "added" | "changed" | "removed";
  /** False: a picture or a sound. */
  text: boolean;
  before: string | null;
  after: string | null;
  added: number | null;
  removed: number | null;
}

export async function stubTrialTexts(page: Page, files: Record<string, TrialFile>) {
  await page.evaluate((files) => {
    const h = window.__ipc.handlers;
    const on = () => [...window.__studio.trial].sort();
    h.engine_trial_changes = () => on().map((path) => ({ path, kind: files[path]?.kind ?? "changed" }));
    h.engine_trial_counts = () =>
      on().map((path) => ({
        path,
        kind: files[path]?.kind ?? "changed",
        added: files[path]?.added ?? null,
        removed: files[path]?.removed ?? null,
      }));
    h.engine_trial_text = ({ path }) => {
      const name = on().find((p) => path === p || (path as string).endsWith(`/${p}`));
      const file = name ? files[name] : undefined;
      if (!file) throw { kind: "invalid", message: `${path} does not differ from the kept game` };
      return { path: name, ...file };
    };
    // The undo stack, as the host keeps it: a step a decision (of some files, or of the whole
    // change), undone and redone in order; a new step ends what could be redone.
    const steps: { kind: "kept" | "putBack"; files: string[] }[] = [];
    let at = 0;
    const top = () => ({ undo: at, redo: steps.length - at, live: false });
    const record = (kind: "kept" | "putBack", paths: string[]) => {
      steps.length = at;
      steps.push({ kind, files: paths });
      at = steps.length;
      return at;
    };
    const decide = (kind: "kept" | "putBack", paths: string[]) => {
      const mine = on().filter((p) => paths.some((path) => path === p || path.endsWith(`/${p}`)));
      if (mine.length === 0) return { step: 0, files: [] };
      const said = mine.map((path) => ({ path, kind: files[path]?.kind ?? "changed" }));
      window.__studio.trial = window.__studio.trial.filter((p) => !mine.includes(p));
      return { step: record(kind, mine), files: said };
    };
    h.engine_trial_discard_files = ({ paths }) => decide("putBack", paths as string[]);
    h.engine_trial_keep_files = ({ paths }) => decide("kept", paths as string[]);
    const keepAll = h.engine_trial_keep!;
    h.engine_trial_keep = (args) => {
      const all = on();
      if (args.paths === null && all.length > 0) record("kept", all);
      return keepAll(args);
    };
    const discardAll = h.engine_trial_discard!;
    h.engine_trial_discard = (args) => {
      const all = on();
      if (all.length > 0) record("putBack", all);
      return discardAll(args);
    };
    h.engine_steps = () => {
      const step = steps[at - 1];
      return { kind: step?.kind ?? null, step: step ? at : 0, files: step?.files ?? [], ...top() };
    };
    // Every step with its kind and files, as `engine_steps_list` answers: the ones Undo can
    // reach from the next one back, then the undone ones from the next redo on.
    h.engine_steps_list = () => [
      ...steps
        .slice(0, at)
        .map((step, i) => ({ step: i + 1, ...step, undone: false, fromTop: at - 1 - i }))
        .reverse(),
      ...steps.slice(at).map((step, i) => ({ step: at + i + 1, ...step, undone: true, fromTop: i })),
    ];
    h.engine_trial_undo = () => {
      const step = steps[at - 1];
      if (!step) return { kind: null, step: 0, files: [], ...top() };
      const number = at;
      at--;
      window.__studio.trial = [...window.__studio.trial, ...step.files];
      window.__studio.trialEnded = null;
      return { kind: step.kind, step: number, files: step.files, ...top() };
    };
    h.engine_trial_redo = () => {
      const step = steps[at];
      if (!step) return { kind: null, step: 0, files: [], ...top() };
      at++;
      window.__studio.trial = window.__studio.trial.filter((p) => !step.files.includes(p));
      return { kind: step.kind, step: at, files: step.files, ...top() };
    };
  }, files);
}
