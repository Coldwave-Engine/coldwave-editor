/**
 * The last picture of each game a person had open, kept small in this browser profile so
 * the start screen can show games as they looked, not as folder names. The game view
 * writes them; the start screen reads them.
 */
const PREFIX = "coldwave.picture:";
const INDEX = "coldwave.pictures";
/** Games remembered; the one written longest ago goes first. */
export const PICTURES_KEPT = 12;
const WIDTH = 480;

function index(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(INDEX) ?? "[]");
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** Keeps `canvas` as the picture of the game in folder `root`. */
export function keepGamePicture(root: string, canvas: HTMLCanvasElement): void {
  if (!canvas.width || !canvas.height) return;
  try {
    const small = document.createElement("canvas");
    small.width = Math.min(WIDTH, canvas.width);
    small.height = Math.round((small.width / canvas.width) * canvas.height);
    const pen = small.getContext("2d");
    if (!pen) return;
    pen.imageSmoothingEnabled = false;
    pen.drawImage(canvas, 0, 0, small.width, small.height);
    const kept = [...index().filter((path) => path !== root), root];
    for (const old of kept.splice(0, Math.max(0, kept.length - PICTURES_KEPT))) localStorage.removeItem(PREFIX + old);
    localStorage.setItem(PREFIX + root, small.toDataURL("image/png"));
    localStorage.setItem(INDEX, JSON.stringify(kept));
  } catch {
    // No room, or no storage: the start screen shows the game without a picture.
  }
}

/** The kept picture of the game in `root`, as an image address; null when there is none. */
export function gamePicture(root: string): string | null {
  try {
    const url = localStorage.getItem(PREFIX + root);
    return url?.startsWith("data:image/") ? url : null;
  } catch {
    return null;
  }
}

/** Keeps the picture at `url` (a `data:` address) for the game in `root`, at the kept size. */
export function keepGamePictureFrom(root: string, url: string): Promise<void> {
  return new Promise((done) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d")?.drawImage(image, 0, 0);
      keepGamePicture(root, canvas);
      done();
    };
    image.onerror = () => done();
    image.src = url;
  });
}
