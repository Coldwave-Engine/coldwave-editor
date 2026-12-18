/**
 * A font in the viewer: a sample line at each size the game writes it in (its text styles,
 * `[fonts]` in the project file, that name this file), and its glyphs of the printable range
 * in a grid. Drawn here by the editor from the file (the webview reads it); the engine's own
 * reader draws the game's text, pixel for pixel, in the game.
 */
import { useEffect, useState } from "react";
import { call, commands } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { entriesOf } from "./clips";
import { useStudio } from "./store";
import type { Shown } from "./AssetViewer";
import look from "./Viewer.module.css";

export interface FontStyle {
  name: string;
  size: number | null;
  files: string[];
}

/** The text styles of a project file's `[fonts]`, each on one line: `body = { files = ["…"], size = 24 }`. */
export function fontStylesOf(project: string): FontStyle[] {
  const out: FontStyle[] = [];
  let inside = false;
  for (const raw of project.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("[")) {
      inside = /^\[fonts\]\s*(#.*)?$/.test(line);
      continue;
    }
    const m = inside ? /^([\w-]+)\s*=\s*(\{.*\})\s*(#.*)?$/.exec(line) : null;
    const entries = m ? entriesOf(m[2]!) : null;
    if (!m || !entries) continue;
    const said = new Map(entries);
    const size = Number(said.get("size"));
    const files = [...(said.get("files") ?? "").matchAll(/"([^"]+)"/g)].map((f) => f[1]!);
    out.push({ name: m[1]!, size: Number.isFinite(size) && said.has("size") ? size : null, files });
  }
  return out;
}

/** The printable range the grid shows. */
const GLYPHS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
const SAMPLE = "The quick brown fox jumps over the lazy dog 0123456789";
/** Sizes shown when no style of the game names the file. */
const PLAIN = [16, 32];

async function loadFace(full: string, family: string): Promise<FontFace | null> {
  const parts: Uint8Array[] = [];
  let offset = 0;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- reads the font in ranges, each from where the one before ended
    const range = await call(commands.fsReadRange(full, offset, 1 << 20)).catch(() => null);
    if (!range) return null;
    const bin = atob(range.data);
    const part = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) part[i] = bin.charCodeAt(i);
    parts.push(part);
    offset += part.length;
    if (offset >= range.total || part.length === 0) break;
  }
  const bytes = new Uint8Array(offset);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  try {
    const face = new FontFace(family, bytes.buffer);
    await face.load();
    document.fonts.add(face);
    return face;
  } catch {
    return null;
  }
}

export function ViewerFont({ path, full, shown }: { path: string; full: string; shown: Shown }) {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const [family] = useState(() => `viewer-font-${Math.random().toString(36).slice(2)}`);
  const [face, setFace] = useState<"loaded" | "unread" | null>(null);
  const [styles, setStyles] = useState<FontStyle[]>([]);
  useEffect(() => {
    let current = true;
    let loaded: FontFace | null = null;
    void loadFace(full, family).then((face) => {
      loaded = face;
      if (current) setFace(face ? "loaded" : "unread");
      // Shut before it was read: the face goes at once.
      else if (face) document.fonts.delete(face);
    });
    return () => {
      current = false;
      if (loaded) document.fonts.delete(loaded);
    };
  }, [full, family]);
  useEffect(() => {
    if (!project) return;
    let current = true;
    void call(commands.fsReadText(project))
      .then(fontStylesOf, () => [])
      .then((all) => current && setStyles(all.filter((s) => s.files.includes(path))));
    return () => {
      current = false;
    };
  }, [project, path]);
  useEffect(() => {
    shown.play(null);
    if (face === "unread") return shown.say(tx("The editor cannot read this font."));
    shown.say(
      styles.length
        ? styles
            .map((s) => (s.size !== null ? tx`the style ${s.name} at ${s.size} px` : tx`the style ${s.name}`))
            .join(" · ")
        : tx("No text style of the game names it"),
    );
  });
  const sizes = styles.length
    ? styles.map((s) => ({ name: s.name, size: s.size ?? 24 }))
    : PLAIN.map((size) => ({ name: null, size }));
  if (face === "unread")
    return (
      <div className={look.room} data-room="font">
        <p className={look.say}>{tx("The editor cannot read this font.")}</p>
      </div>
    );
  return (
    <>
      <div className={look.fontRoom} data-room="font" style={{ visibility: face ? "visible" : "hidden" }}>
        {sizes.map((s) => (
          <div key={`${s.name}${s.size}`} className={look.sample}>
            <span className={look.sampleSize}>
              {s.name ? `${s.name} · ` : ""}
              {s.size} px
            </span>
            <span style={{ fontFamily: family, fontSize: s.size }}>{SAMPLE}</span>
          </div>
        ))}
        <div className={look.glyphs} role="grid" aria-label={tx("Its glyphs")}>
          {GLYPHS.map((g) => (
            <span
              key={g}
              role="gridcell"
              title={`U+${g.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`}
              style={{ fontFamily: family }}
            >
              {g}
            </span>
          ))}
        </div>
      </div>
      <div className={look.foot}>
        <span>{tx("Drawn here by the editor from the file; the game draws it with the engine's own reader")}</span>
        <span className={look.grow} />
        <span className={look.footPath}>{path}</span>
      </div>
    </>
  );
}
