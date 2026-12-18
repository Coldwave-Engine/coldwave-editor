import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function modulePathCollisions(paths: readonly string[]): string[][] {
  const modules = new Map<string, string[]>();
  for (const path of paths) {
    if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
    const key = path.replace(/\.[cm]?[jt]sx?$/, "").toLowerCase();
    const group = modules.get(key) ?? [];
    group.push(path);
    modules.set(key, group);
  }
  return [...modules.values()].filter((group) => group.length > 1);
}

export async function checkModulePaths(root = fileURLToPath(new URL("../src", import.meta.url))) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => resolve(entry.parentPath, entry.name));
  const collisions = modulePathCollisions(files);
  if (collisions.length)
    throw new Error(
      `Module names collide on case-insensitive filesystems:\n${collisions.map((group) => group.join("\n")).join("\n\n")}`,
    );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await checkModulePaths();
  console.log("Case-insensitive module paths checked");
}
