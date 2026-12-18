/**
 * The frame a thing's clip shows, small, before the clip's choice in the `Clip` part: the
 * cell of the clip's sheet the engine says the thing is on (`Clip.frame`), cut as the project
 * file writes the clip. Pressing it opens the Animation layout on that clip. The clips are the
 * project file's, read as it is on disk; nothing is drawn of a clip the file does not write.
 */
import { useEffect, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { useArrangement } from "./arrangement";
import { cellsOf, clipsOf, type SheetClip } from "./clips";
import { projectPath } from "./model";
import { frameFit } from "./partSays";
import { sheet } from "./sheets";
import { useStudio } from "./store";
import look from "./PartLook.module.css";

/** The picture's side inside the 22 px box and its line. */
const SIDE = 20;

/**
 * The clips the project file writes, while they are `wanted`: read again when the game is
 * loaded again and when the window comes back from the Animation layout, where they are set.
 * Null: not read, or a file with no `[clips]`.
 */
export function useProjectClips(wanted: boolean): SheetClip[] | null {
  const project = useStudio((s) => s.project);
  const info = useStudio((s) => s.info);
  const arrangement = useArrangement((s) => s.arrangement);
  const [read, setRead] = useState<{ project: string; clips: SheetClip[] | null } | null>(null);
  useEffect(() => {
    if (!project || !wanted) return;
    let current = true;
    void call(commands.fsReadText(project))
      .then(
        (text) => clipsOf(text).clips,
        () => null,
      )
      .then((clips) => current && setRead({ project, clips }));
    return () => {
      current = false;
    };
  }, [project, wanted, info, arrangement]);
  return wanted && project && read?.project === project ? read.clips : null;
}

/** A picture of the game by its name in the game's folder; null while it is read or when it is none. */
function usePicture(name: string | null): HTMLImageElement | null {
  const project = useStudio((s) => s.project);
  const path = project && name ? projectPath(project, name) : null;
  const [loaded, setLoaded] = useState<{ path: string; image: HTMLImageElement | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let current = true;
    void sheet(path).then((image) => current && setLoaded({ path, image }));
    return () => {
      current = false;
    };
  }, [path]);
  return path && loaded?.path === path ? loaded.image : null;
}

export function ClipPlaying({ clips }: { clips: readonly SheetClip[] }) {
  const tx = useTx();
  const held = useStudio((s) => {
    const of = (part: string, name: string) =>
      s.values.find((c) => c.component === part)?.fields.find((f) => f.name === name)?.value.value;
    return `${String(of("Clip", "frame") ?? 0)}|${String(of("Sprite", "image") ?? "")}|${String(of("Clip", "name") ?? "")}`;
  });
  const [frame, own, ...rest] = held.split("|");
  const name = rest.join("|");
  const clip = clips.find((c) => c.name === name) ?? null;
  // A clip that names no picture plays on the sprite's own.
  const image = usePicture(clip ? (clip.image ?? (own || null)) : null);
  const cells = clip ? cellsOf(clip) : [];
  const cell = cells[Math.min(Math.max(0, Number(frame) || 0), cells.length - 1)] ?? null;
  const cut = cell ? `${cell.x},${cell.y},${cell.w},${cell.h}` : null;
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const pen = canvas?.getContext("2d");
    if (!canvas || !pen || !image || !cut) return;
    const [x, y, w, h] = cut.split(",").map(Number) as [number, number, number, number];
    const fit = frameFit(w, h, SIDE);
    const [dw, dh] = [Math.max(1, Math.round(w * fit.scale * 2)), Math.max(1, Math.round(h * fit.scale * 2))];
    pen.imageSmoothingEnabled = fit.smooth;
    pen.imageSmoothingQuality = "high";
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(image, x, y, w, h, Math.round((canvas.width - dw) / 2), Math.round((canvas.height - dh) / 2), dw, dh);
    canvas.dataset.drawn = "true";
  }, [image, cut]);
  if (!clip) return null;
  return (
    <button
      type="button"
      className={look.playing}
      aria-label={tx`Show ${name} in the Animation layout`}
      title={tx`Show ${name} in the Animation layout`}
      onClick={() => void executeAction("studio.layout.animation", { clip: name })}
    >
      {image && cut && (
        <canvas
          ref={ref}
          className={look.frame}
          style={{ width: SIDE, height: SIDE }}
          width={SIDE * 2}
          height={SIDE * 2}
          data-testid="studio-clip-playing"
          data-cut={cut}
          aria-hidden
        />
      )}
    </button>
  );
}
