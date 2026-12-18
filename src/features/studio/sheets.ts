import { call, commands } from "@/platform/ipc";

const sheets = new Map<string, Promise<HTMLImageElement | null>>();

/** A project's picture, read once however many places show parts of it. */
export function sheet(path: string): Promise<HTMLImageElement | null> {
  let loading = sheets.get(path);
  if (!loading) {
    loading = call(commands.fsReadImage(path))
      .then(
        (url) =>
          new Promise<HTMLImageElement | null>((done) => {
            const image = new Image();
            image.onload = () => done(image);
            image.onerror = () => done(null);
            image.src = url;
          }),
      )
      .catch(() => null);
    sheets.set(path, loading);
  }
  return loading;
}
