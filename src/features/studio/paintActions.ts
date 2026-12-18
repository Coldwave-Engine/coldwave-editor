/**
 * The tile painter's actions: start and stop painting a map, its four tools, the brush's size,
 * the layer and the tile in hand, and a press of the pointer on the map. Each control of the
 * painter runs one of these, as every control of the Studio runs an action.
 */
import type { StudioAction } from "./actions";
import { newMap } from "./newMap";
import {
  paintPress,
  pickChar,
  pickTile,
  setBrushSize,
  setPaintTool,
  startPaint,
  stepBrushSize,
  stopPaint,
  usePaint,
  type PaintTool,
} from "./paint";
import { OVER_GAME_CONTEXT, PAINTING_CONTEXT, PICKED_CONTEXT, RUNNING_CONTEXT, TYPING_CONTEXT } from "./actions";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

const PAINT_TOOLS: [tool: PaintTool, id: string, title: string, sentence: string, description: string][] = [
  [
    "brush",
    "brush",
    "Brush",
    "Paint tiles",
    "While painting a tilemap: a press or a drag writes the picked tile into the cells under it. With a tilemap picked, starts painting it with this tool.",
  ],
  [
    "erase",
    "erase",
    "Erase",
    "Erase tiles",
    "While painting a tilemap: a press or a drag empties the cells under it. A drag with the right button erases whatever the tool. With a tilemap picked, starts painting it with this tool.",
  ],
  [
    "fill",
    "fill",
    "Fill",
    "Fill tiles",
    "While painting a tilemap: a press writes the picked tile into every joined cell that holds what the pressed one does. With a tilemap picked, starts painting it with this tool.",
  ],
  [
    "rect",
    "rectangle",
    "Rectangle",
    "Rectangle of tiles",
    "While painting a tilemap: a drag writes the picked tile into every cell of the rectangle it spans. With a tilemap picked, starts painting it with this tool.",
  ],
];

export function paintActions(): StudioAction[] {
  // When the keys are the tile painter's: its letters, and Escape to leave it. Read when the
  // actions are made, not when this module loads: the names come from actions.ts, which loads it.
  const PAINTING = `${OVER_GAME_CONTEXT} && ${PAINTING_CONTEXT} && !${TYPING_CONTEXT}`;
  return [
    {
      id: "studio.tiles.paint",
      title: "Paint tiles",
      sentence: "Paint the picked map",
      description:
        "Paints the picked thing's tilemap in the game's picture: brush, erase, fill and rectangle write its rows, live in the game, and each stroke is one step in the scene file. Escape stops.",
      category: "Game",
      when: `${RUNNING_CONTEXT} && ${PICKED_CONTEXT}`,
      toggled: () => usePaint.getState().entity !== null,
      run: () => startPaint(),
    },
    {
      id: "studio.tiles.new",
      title: "Paint a new map",
      sentence: "Paint a new map",
      description:
        "Makes a map to paint in the scene: a thing named tiles at the frame's corner with a Tilemap cut from the game's tileset (else its first picture), as many empty cells as fill the frame, written to the scene file; then paints it with the sheet's first tile.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => newMap(),
    },
    {
      id: "studio.tiles.stop",
      keyWhen: PAINTING,
      title: "Stop painting tiles",
      sentence: "Stop painting tiles",
      category: "Game",
      when: PAINTING_CONTEXT,
      run: () => stopPaint(),
    },
    ...PAINT_TOOLS.map(([tool, id, title, sentence, description]) => ({
      id: `studio.tiles.${id}`,
      keyWhen: PAINTING,
      title,
      sentence,
      description,
      category: "Game",
      when: `${RUNNING_CONTEXT} && (${PICKED_CONTEXT} || ${PAINTING_CONTEXT})`,
      toggled: () => usePaint.getState().entity !== null && usePaint.getState().tool === tool,
      run: async () => {
        if (!usePaint.getState().entity) await startPaint();
        setPaintTool(tool);
      },
    })),
    {
      id: "studio.tiles.size",
      title: "Brush size",
      description:
        "While painting a tilemap, how many tiles across the brush is. Argument: { size }, one of 1, 2, 3 and 5.",
      category: "Game",
      when: PAINTING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const size = record(arg)?.size;
        if (typeof size === "number") setBrushSize(size);
      },
    },
    {
      id: "studio.tiles.larger",
      keyWhen: PAINTING,
      title: "Larger brush",
      sentence: "A larger brush",
      category: "Game",
      when: PAINTING_CONTEXT,
      run: () => stepBrushSize(1),
    },
    {
      id: "studio.tiles.smaller",
      keyWhen: PAINTING,
      title: "Smaller brush",
      sentence: "A smaller brush",
      category: "Game",
      when: PAINTING_CONTEXT,
      run: () => stepBrushSize(-1),
    },
    {
      id: "studio.tiles.layer",
      title: "Paint another tilemap",
      description:
        "While painting, paints the tilemap of another thing instead, with the same tool. Argument: the thing's id.",
      category: "Game",
      when: PAINTING_CONTEXT,
      hidden: true,
      run: ({ arg }) => (typeof arg === "string" ? startPaint(arg) : undefined),
    },
    {
      id: "studio.tiles.pick",
      title: "Pick a tile to paint with",
      description:
        "While painting a tilemap, sets what the brush writes. Argument: { index } for a cell of the sheet, counted along its rows from 0 (a cell the legend has no character for gets one), or { char } for a character of the rows.",
      category: "Game",
      when: PAINTING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const pick = record(arg);
        if (typeof pick?.index === "number") await pickTile(pick.index);
        else if (typeof pick?.char === "string") pickChar(pick.char);
      },
    },
    {
      id: "studio.tiles.press",
      title: "Paint at a point",
      description:
        'While painting a tilemap, the pointer on the map. Argument: { phase: "down" | "move" | "up", x, y } in frame units, y up; `alt: true` on down picks what is there, `erase: true` erases whatever the tool. Up ends the stroke and writes the scene file.',
      category: "Game",
      when: PAINTING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const at = record(arg);
        const phase = at?.phase;
        if (
          (phase === "down" || phase === "move" || phase === "up") &&
          typeof at?.x === "number" &&
          typeof at.y === "number"
        )
          await paintPress(phase, at.x, at.y, { alt: at.alt === true, erase: at.erase === true });
      },
    },
  ];
}
