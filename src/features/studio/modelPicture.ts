/** The engine draws an asset apart from the game, through the same read door as its cook. */
import { useEffect, useState } from "react";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";
import { useStudio } from "./store";

type ModelPicture =
  | { kind: "picture"; url: string; width: number; height: number }
  | { kind: "missing" }
  | { kind: "error"; message: string };

export async function readModelPicture(path: string): Promise<ModelPicture> {
  try {
    const raw = await call(
      commands.engineRead(
        "assets.picture",
        JSON.stringify({
          path,
          width: 640,
          height: 480,
          yaw: 30,
          pitch: 20,
        }),
      ),
    );
    const picture = JSON.parse(raw) as { png: string; width: number; height: number };
    if (typeof picture.png !== "string" || !picture.png || !(picture.width > 0) || !(picture.height > 0)) {
      throw new Error("The engine returned no model picture.");
    }
    return {
      kind: "picture",
      url: `data:image/png;base64,${picture.png}`,
      width: picture.width,
      height: picture.height,
    };
  } catch (error) {
    const message = errorText(error);
    return /\bE0412\b/.test(message) ? { kind: "missing" } : { kind: "error", message };
  }
}

export function useModelPicture(path: string): ModelPicture | null {
  const project = useStudio((s) => s.project);
  const info = useStudio((s) => s.info);
  const [read, setRead] = useState<{ project: string; path: string; info: typeof info; picture: ModelPicture } | null>(
    null,
  );
  useEffect(() => {
    if (!project) return;
    let current = true;
    void readModelPicture(path).then((picture) => {
      if (current) setRead({ project, path, info, picture });
    });
    return () => {
      current = false;
    };
  }, [project, path, info]);
  return read?.project === project && read?.path === path && read.info === info ? read.picture : null;
}
