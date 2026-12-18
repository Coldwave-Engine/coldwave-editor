/**
 * The kit's marks for the rows of the workbench's menus (the Things pane's +): registered by
 * name as icons the menus draw at their size, in the menu's own ink, stroked as the kit draws
 * its icons. The paths are the frame's.
 */
import { registerExternalIcons } from "@/ui/icons";

const PATHS: Record<string, string> = {
  thing: "M8 2l5.2 3v6L8 14l-5.2-3V5zM8 8l5.2-3M8 8L2.8 5M8 8v6",
  kept: "M4.5 2.5h7v11L8 10.9l-3.5 2.6z",
  image: "M2.5 3h11v10h-11zM2.5 10.6l3.2-3.2 2.6 2.6 2-2 3.2 3.2M10.5 5.7v.2",
  scene: "M2.5 6h11v7.5h-11zM2.5 6l1-3.2 10.3 1.5.2 1.7M6 3.3l1 2.7M9.8 3.9l1 2.1",
  script: "M5.4 4.2L2 8l3.4 3.8M10.6 4.2L14 8l-3.4 3.8M9 2.8L7 13.2",
};

/** The menu icon name of a kit mark. */
export const kitIcon = (name: keyof typeof PATHS): string => `ext:kit/${name}`;

/** Registers the marks; the returned function takes them away again. */
export function installKitIcons(): () => void {
  return registerExternalIcons(
    Object.entries(PATHS).map(([name, d]) => [
      kitIcon(name),
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`,
    ]),
  );
}
