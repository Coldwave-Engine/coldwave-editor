/**
 * What the docked Inspector draws of a part beyond its plain fields, as the frame's: the
 * picked thing's own frame of its sheet (in the head and on the Image row), the Image row's
 * link and what the picture holds, a folded part's words, a value picked from a short list,
 * a value the engine writes, which is read and not set, and the words over a sort of rows.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import type { EngineComponent, EngineComponentValues, EngineValue } from "@/platform/ipc";
import clsx from "clsx";
import { Icon, MenuList, Popup, T } from "@/ui";
import { useCookedWords } from "./AssetOpen";
import { isAtlas, useCooked } from "./assetsCooked";
import { useDock } from "./dock";
import { plainName } from "./groups";
import { loadLibrary } from "./library";
import { fieldText, projectPath } from "./model";
import { useModelParts } from "./modelParts";
import { frameFit, framesSay, partClauses, spriteCut, type SheetSize } from "./partSays";
import { sheet } from "./sheets";
import { useStudio } from "./store";
import styles from "./PartLook.module.css";
import rows from "./Studio.module.css";

/** The picked thing's part that names a picture (its Sprite, a tile map), when it names one. */
function usePictured(part: string): EngineComponentValues | null {
  return useStudio((s) => {
    const sprite = s.values.find((c) => c.component === part);
    const image = sprite?.fields.find((f) => f.name === "image")?.value;
    return sprite && image?.kind === "text" && image.value ? sprite : null;
  });
}

/** A picture of the game, read once: the image, or null while it is read or when it is not a picture. */
function useSheet(name: string | null): HTMLImageElement | null {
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

/** The part of its picture a sprite shows; all of it when the game cuts nothing. */
const cutOf = (sprite: EngineComponentValues, image: HTMLImageElement) =>
  spriteCut(sprite, sizeOf(image)) ?? [0, 0, image.naturalWidth, image.naturalHeight];

const sizeOf = (image: HTMLImageElement | null): SheetSize | null =>
  image ? { w: image.naturalWidth, h: image.naturalHeight } : null;

/**
 * The picked thing's own frame of its sheet, as the game cuts it (a Sprite's `src_*`), whole
 * and centred in a square of `size` pixels, at the largest whole scale that fits so that its
 * pixels are all one size (`frameFit`). A thing with no cut shows its whole picture the same
 * way: contained, never stretched. Nothing for a file that is missing or is not a picture.
 */
export function FramePicture({ size, testId, of = "Sprite" }: { size: number; testId: string; of?: string }) {
  const sprite = usePictured(of);
  const image = useSheet(sprite ? String(sprite.fields.find((f) => f.name === "image")!.value.value) : null);
  const ref = useRef<HTMLCanvasElement>(null);
  const cut = sprite && image ? cutOf(sprite, image) : null;
  useEffect(() => {
    const canvas = ref.current;
    const pen = canvas?.getContext("2d");
    if (!canvas || !pen || !image || !sprite) return;
    const [x, y, w, h] = cutOf(sprite, image);
    // The canvas holds twice the square's pixels, for a sharp edge on a dense screen.
    const fit = frameFit(w, h, size);
    const [dw, dh] = [Math.max(1, Math.round(w * fit.scale * 2)), Math.max(1, Math.round(h * fit.scale * 2))];
    pen.imageSmoothingEnabled = fit.smooth;
    pen.imageSmoothingQuality = "high";
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(image, x, y, w, h, Math.round((canvas.width - dw) / 2), Math.round((canvas.height - dh) / 2), dw, dh);
    canvas.dataset.drawn = "true";
  }, [image, sprite, size]);
  if (!image || !cut) return null;
  return (
    <canvas
      ref={ref}
      className={styles.frame}
      style={{ width: size, height: size }}
      width={size * 2}
      height={size * 2}
      data-testid={testId}
      data-cut={cut.join()}
      data-sheet={`${image.naturalWidth} × ${image.naturalHeight}`}
      aria-hidden
    />
  );
}

/** Shows a file among the game's files, picked: the dock's Assets, read first so the file is known there. */
async function showFile(path: string) {
  if (useDock.getState().panel !== "assets") await executeAction("studio.assets.show");
  await loadLibrary();
  await executeAction("studio.assets.pick", { path });
}

/**
 * The Image row's value, as the frame's: the thing's frame of the picture, the file as a
 * link that shows it among the game's files, and under it what the picture holds.
 */
export function ImageValue({ of, name, label }: { of: string; name: string; label: string }) {
  const tx = useTx();
  const part = usePictured(of);
  const image = useSheet(name || null);
  // An atlas says its frames and its page, as the cook lists them.
  const atlas = useCookedWords(useCooked(isAtlas(name) ? name : null));
  // A sprite's picture holds frames of its cut; another's (a tile map's sheet) says its size.
  const holds = !part
    ? ""
    : atlas
      ? atlas
      : of === "Sprite"
        ? framesSay(part, sizeOf(image))
        : image
          ? `${image.naturalWidth} × ${image.naturalHeight}`
          : "";
  return (
    <span className={styles.image}>
      <FramePicture size={36} testId="studio-image" of={of} />
      <span className={styles.imageSays}>
        <button
          type="button"
          className={styles.link}
          aria-label={label}
          title={tx("Show in the game's files")}
          data-testid="studio-image-link"
          onClick={() => void showFile(name)}
        >
          {name}
        </button>
        {holds && (
          <span className={styles.imageHolds} data-testid="studio-image-holds">
            {holds}
          </span>
        )}
      </span>
    </span>
  );
}

/**
 * What a folded part says at its head's end; a picture's part says its frames once the picture
 * is read. The words are clauses: where the head is too narrow for all of them the last are
 * left out, one at a time, so none is ever cut short.
 */
export function PartSum({ values, schema }: { values: EngineComponentValues; schema: EngineComponent | undefined }) {
  // Words from the catalog: said again when the language changes.
  useTx();
  const image = values.component === "Sprite" ? values.fields.find((f) => f.name === "image")?.value : undefined;
  const read = useSheet(image?.kind === "text" && image.value ? image.value : null);
  const stepped = useStudio((s) => s.step > 0);
  const model = values.component === "Mesh" ? values.fields.find((f) => f.name === "file")?.value : undefined;
  const parts = useModelParts(model?.kind === "text" && model.value ? model.value : null);
  const clauses = partClauses(values, schema, { sheet: sizeOf(read), stepped, parts: parts?.length });
  const line = clauses.join(" · ");
  const ref = useRef<HTMLSpanElement>(null);
  // How many clauses fit, for these words at this width; all of them until one is seen not to.
  const [fit, setFit] = useState({ line, count: clauses.length });
  if (fit.line !== line) setFit({ line, count: clauses.length });
  const count = Math.min(fit.count, clauses.length);
  useLayoutEffect(() => {
    const box = ref.current?.parentElement;
    if (box && count > 1 && box.scrollWidth > box.clientWidth) setFit({ line, count: count - 1 });
  }, [line, count]);
  // The head grew or shrank: the words are fitted afresh.
  useEffect(() => {
    const head = ref.current?.parentElement?.parentElement;
    if (!head) return;
    let width = head.clientWidth;
    const watch = new ResizeObserver(() => {
      if (head.clientWidth === width) return;
      width = head.clientWidth;
      setFit((f) => ({ line: f.line, count: Number.MAX_SAFE_INTEGER }));
    });
    watch.observe(head);
    return () => watch.disconnect();
  }, []);
  return (
    <span ref={ref} title={count < clauses.length ? line : undefined}>
      {clauses.slice(0, count).join(" · ")}
    </span>
  );
}

/**
 * Whether the pointer has rested on a part: what its head shows at its end on pointing
 * ("Remove") is seen, and can be pressed, only then. A person who arrives and presses at
 * once presses the head, which folds the part, never a word that was not there yet.
 */
export function useRested() {
  const [rested, setRested] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return {
    "data-rested": rested || undefined,
    onPointerEnter: () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setRested(true), 150);
    },
    onPointerLeave: () => {
      window.clearTimeout(timer.current);
      setRested(false);
    },
  };
}

/** A yes-or-no: the frame's check box, a real one under what is drawn of it. */
export function Tick({ label, value, set }: { label: string; value: EngineValue; set: (on: boolean) => void }) {
  const checked = value.kind === "bool" && value.value;
  return (
    <span className={styles.tick}>
      <input type="checkbox" checked={checked} aria-label={label} onChange={(e) => set(e.target.checked)} />
      <span className={styles.tickBox} aria-hidden>
        {checked && <Icon name="check" size={10} />}
      </span>
    </span>
  );
}

/**
 * A value that is one of a short list: the kit's select. Its list hangs under it, as wide as
 * it is and named for the field. A value a hand set is marked as a number's box is: the
 * stronger line, and the kit's diamond before the chevron.
 */
export function Choice({
  label,
  value,
  choices,
  word = (value) => value,
  changed,
  onPick,
}: {
  label: string;
  value: string;
  choices: readonly string[];
  /** Display words can differ from the engine values; the choice still sends its value. */
  word?: (value: string) => string;
  /** The value stands as a hand set it. */
  changed: boolean;
  onPick: (value: string) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={clsx(styles.select, changed && styles.selectSet)}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        data-changed={changed || undefined}
        data-studio-choice
        onClick={() => setOpen(!open)}
      >
        <span className={styles.selectValue}>{word(value)}</span>
        {changed && <span className={styles.selectSetMark} data-set-mark aria-hidden />}
        <Icon name="chevron-down" size={12} className={styles.selectMark} />
      </button>
      <Popup
        open={open}
        onClose={() => setOpen(false)}
        anchor={button}
        placement="bottom-start"
        role="presentation"
        autoFocus={false}
        matchWidth
        maxWidthOverAnchor={0}
        unstyled
        className={styles.selectList}
      >
        <MenuList
          aria-label={label}
          iconColumn={false}
          onDone={() => setOpen(false)}
          items={choices.map((choice) => ({
            label: word(choice),
            verbatim: true,
            checked: choice === value,
            run: () => onPick(choice),
          }))}
        />
      </Popup>
    </>
  );
}

/**
 * A row the engine writes each step (a car's speed, its gear): the value as the game has it
 * now, read and never set, followed while the game plays as every other row is. "Why?" asks
 * what wrote it, as of any value.
 */
export function Reading({ component, name, value }: { component: string; name: string; value: EngineValue }) {
  const tx = useTx();
  const label = `${component} ${name}`;
  return (
    <div className={rows.kv} data-reading={name}>
      <span className={rows.kvName} title={tx("Written by the engine")}>
        {plainName(name)}
      </span>
      <output className={styles.reading} aria-label={label}>
        {fieldText(value)}
      </output>
      <button
        type="button"
        className={rows.kvWhy}
        aria-label={tx`Why is ${label} so?`}
        onClick={() => void executeAction("studio.why.value", { component, field: name })}
      >
        <T>Why?</T>
      </button>
    </div>
  );
}

/** The words over the rows of one sort, where a part's fields are of several: "Driven by", "Made of". */
export function RowHead({ title }: { title: string }) {
  return (
    <div className={styles.rowHead} role="heading" aria-level={4}>
      {title}
    </div>
  );
}
