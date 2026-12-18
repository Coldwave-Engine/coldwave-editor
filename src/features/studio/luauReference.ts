/**
 * The engine's reference page of a name, opened from a script: a hover's last line links to it,
 * and going to the declaration of the engine's own part, field or call opens it. The page is
 * the engine's own (`reference.read`, as `frost reference NAME` prints it); from an engine that
 * does not answer it, the page is cut from the whole reference the editor already holds
 * (`frost reference --all`): the rows of its tables that name it, and their section of prose.
 */
import type { EditorView } from "@codemirror/view";
import { openPopup } from "@/editor/lsp/popupStore";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";

/** What a link to a reference page starts with: a hover's markdown links to `#reference:sound.play`. */
export const REFERENCE_LINK = "#reference:";
/** The most lines of a section's prose a page shows. */
const SECTION_LINES = 40;

let reference = "";

/** The whole reference, as the engine wrote it for the game in front. */
export function setReferenceText(text: string): void {
  reference = text;
}

const heading = (line: string) => /^(#{2,3}) (.+)$/.exec(line);

/** A row of a reference table whose first cell names `name`: `sound.play(…)`, `Transform`, `get(…)`. */
function namesIt(row: string, name: string): boolean {
  const cells = row.split("|").map((c) => c.trim());
  const first = cells[1] ?? "";
  const dot = name.indexOf(".");
  if (dot > 0 && /^[A-Z]/.test(name)) {
    // `Part.field`: the part's row of that field.
    return first === `\`${name.slice(0, dot)}\`` && cells[2] === `\`${name.slice(dot + 1)}\``;
  }
  return first.startsWith(`\`${name}(`) || first === `\`${name}\`` || first.startsWith(`\`${name} `);
}

/** The reference's page of `name`, as markdown; null when the reference does not name it. */
export function referencePage(text: string, name: string): string | null {
  const lines = text.split("\n");
  let header: string[] = [];
  let section = "";
  const rows: { at: number; row: string; header: string[]; section: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const h = heading(line);
    if (h) section = h[2]!;
    if (/^\|.*\|\s*$/.test(line) && /^\|\s*-/.test(lines[i + 1] ?? "")) header = [line, lines[i + 1]!];
    else if (/^\|/.test(line) && !/^\|\s*-/.test(line) && namesIt(line, name))
      rows.push({ at: i, row: line, header, section });
  }
  if (!rows.length) return null;
  // The prose: the section named after what the name begins with (`sound.play`: Sound, `state`).
  const head = name.split(".")[0]!.toLowerCase();
  const wanted = (title: string) => title.replace(/`/g, "").toLowerCase();
  const from = lines.findIndex((l) => {
    const h = heading(l);
    return h !== null && h[1] === "###" && wanted(h[2]!) === head;
  });
  const prose: string[] = [];
  if (from >= 0) {
    prose.push(lines[from]!);
    for (let i = from + 1; i < lines.length && !heading(lines[i]!) && prose.length <= SECTION_LINES; i++)
      prose.push(lines[i]!);
  }
  const table = [...rows[0]!.header, ...rows.map((r) => r.row)];
  // Where the rows are, when no section of prose is the name's own: the page they are on.
  const page = prose.length ? [] : [tx`On the reference's page ${rows[0]!.section}.`];
  return [`### ${name}`, "", ...table, "", ...prose, ...page].join("\n").trimEnd();
}

/**
 * The page of `name` as the engine prints it (`reference.read`, `frost reference NAME`): the
 * entry, the page it is on and an example. An engine that does not answer it, or has no entry
 * of that name, gives the page cut from the whole reference here.
 */
async function pageOf(name: string): Promise<string | null> {
  try {
    const said = JSON.parse(await call(commands.engineRead("reference.read", JSON.stringify({ name })))) as {
      text?: string;
    };
    if (said.text) return said.text;
  } catch {
    // Older, or no such entry: the page cut here.
  }
  return referencePage(reference, name);
}

/** Opens the page of `name` beside the caret, in the editor's documentation popup. False when there is none. */
export async function showReference(view: EditorView, name: string): Promise<boolean> {
  const page = await pageOf(name);
  if (!page) return false;
  const at = view.coordsAtPos(view.state.selection.main.head);
  openPopup({
    kind: "doc",
    anchor: { x: at?.left ?? 0, y: at?.bottom ?? 0 },
    entries: [{ markup: { kind: "markdown", value: page }, language: "luau" }],
    index: 0,
    themeClasses: view.themeClasses,
  });
  return true;
}

/** The last line of a hover: a link to the name's page, when the reference has one. */
export function referenceLine(name: string): string | null {
  if (!referencePage(reference, name)) return null;
  return `[${tx`${name} in the reference`}](${REFERENCE_LINK}${name})`;
}

/**
 * A press on a hover's link to a page opens the page: the hover's own links open web pages and
 * files, and this one is neither, so it is taken before them.
 */
export function installReferenceLinks(view: () => EditorView | null): () => void {
  const onClick = (e: MouseEvent) => {
    const link = (e.target as Element | null)?.closest?.(`a[href^="${REFERENCE_LINK}"]`);
    const at = view();
    if (!link || !at) return;
    e.preventDefault();
    e.stopPropagation();
    void showReference(at, link.getAttribute("href")!.slice(REFERENCE_LINK.length));
  };
  window.addEventListener("click", onClick, true);
  return () => window.removeEventListener("click", onClick, true);
}
