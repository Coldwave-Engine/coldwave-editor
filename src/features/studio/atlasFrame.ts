/**
 * An atlas's frame put on the thing that draws the atlas (the main frame's Assets: "a press on
 * a frame tile sets that thing's frame"). The picked thing when its Sprite draws the atlas;
 * else the first thing the engine lists whose Sprite does (`world.query`), which is picked.
 * The frame is set as any field is, one step Undo takes back; the dock says who draws what.
 */
import { create } from "zustand";
import { executeAction } from "@/platform/actions";
import { setContext } from "@/platform/context";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import type { StudioAction } from "./actions";
import { RUNNING_CONTEXT } from "./actions";
import { errorText } from "./model";
import { happened } from "./saying";
import { selectEntity, useStudio } from "./store";

/** The key's context while an atlas or a model is open in the Assets pane. */
export const ASSET_OPENED_CONTEXT = "studio.assetOpened";

/** The atlas or model open in the Assets pane, which "Open in the viewer" shows large. */
export const useAssetOpened = create<{ path: string | null }>(() => ({ path: null }));

/** Says which atlas or model the Assets pane has open, or none. */
export function assetOpened(path: string | null): void {
  useAssetOpened.setState({ path });
  setContext(ASSET_OPENED_CONTEXT, path !== null);
}

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

/** The text of a field of the picked thing's part, or null when it has none. */
export function pickedText(state: ReturnType<typeof useStudio.getState>, part: string, field: string): string | null {
  const value = state.values.find((c) => c.component === part)?.fields.find((f) => f.name === field)?.value;
  return value?.kind === "text" ? (value.value ?? "") : null;
}

/** The things whose Sprite draws `atlas`, as the engine lists them. */
async function drawersOf(atlas: string): Promise<{ id: string; name: string | null }[]> {
  const said = JSON.parse(
    await call(commands.engineRead("world.query", JSON.stringify({ with: ["Sprite"], fields: ["Sprite.image"] }))),
  ) as { entities?: { id: string; name: string | null; components?: { Sprite?: { image?: unknown } } }[] };
  return (said.entities ?? []).filter((e) => e.components?.Sprite?.image === atlas);
}

/** Waits a moment for the picked thing's parts to be read, after a pick. */
async function partsRead(entity: string): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    const s = useStudio.getState();
    if (s.selection !== entity) return false;
    if (s.values.length) return true;
    // oxlint-disable-next-line no-await-in-loop -- a poll: waits between checks until the condition holds or time runs out
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

export async function showAtlasFrame(atlas: string, frame: string): Promise<void> {
  const key = `atlas:${atlas}:${frame}:${Date.now()}`;
  const file = atlas.replace(/^.*\//, "");
  let entity = useStudio.getState().selection;
  if (!entity || pickedText(useStudio.getState(), "Sprite", "image") !== atlas) {
    let drawers: Awaited<ReturnType<typeof drawersOf>>;
    try {
      drawers = await drawersOf(atlas);
    } catch (e) {
      happened({ key, what: errorText(e) });
      return;
    }
    if (!drawers.length) {
      happened({ key, what: tx`No thing draws ${file}` });
      return;
    }
    entity = drawers[0]!.id;
    selectEntity(entity);
    if (!(await partsRead(entity))) return;
  }
  await executeAction("studio.setField", {
    component: "Sprite",
    field: "frame",
    value: { kind: "text", value: frame },
  });
  const state = useStudio.getState();
  if (state.selection !== entity || pickedText(state, "Sprite", "frame") !== frame) return;
  const thing = state.entities.find((e) => e.id === entity)?.name ?? entity;
  happened({ key, what: tx`${thing} draws ${frame} of ${file}` });
}

export function atlasActions(): StudioAction[] {
  return [
    {
      id: "studio.assets.viewOpened",
      keyWhen: ASSET_OPENED_CONTEXT,
      title: "Open in the viewer",
      sentence: "Open the atlas or model open in Assets in the viewer",
      description:
        "Shows the atlas or the model open in the Assets pane large in the middle, in the viewer, in place of the game, which stays as it was. Argument: { path }; without one, the one open in the pane.",
      category: "Game",
      when: ASSET_OPENED_CONTEXT,
      run: ({ arg }) => {
        const given = record(arg)?.path;
        const path = typeof given === "string" ? given : useAssetOpened.getState().path;
        if (path) void executeAction("studio.viewer.open", { path });
      },
    },
    {
      id: "studio.atlas.frame",
      title: "Show a frame of an atlas",
      description:
        "Sets the frame the picked thing's Sprite shows to a frame of the atlas it draws, as one step Undo takes back; when the picked thing does not draw that atlas, the first thing that does is picked first. The dock's line says which thing draws which frame. Argument: { atlas, frame }, the atlas as the Sprite names it.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const asked = record(arg);
        if (typeof asked?.atlas === "string" && typeof asked.frame === "string")
          await showAtlasFrame(asked.atlas, asked.frame);
      },
    },
  ];
}
