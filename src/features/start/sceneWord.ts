/**
 * What a game calls its scenes, read from the files its project lists: room1, room2 and room3
 * are rooms, level.toml is a level. Any other naming, or a mix, stays "scene".
 */
export type SceneWord = "scene" | "room" | "level";

export function sceneWord(files: readonly string[]): SceneWord {
  const words = new Set(
    files.map((file) =>
      (file.split("/").pop() ?? file)
        .replace(/\.toml$/i, "")
        .replace(/[-_ ]?\d+$/, "")
        .toLowerCase(),
    ),
  );
  if (words.size !== 1) return "scene";
  const [word] = words;
  return word === "room" || word === "level" ? word : "scene";
}
