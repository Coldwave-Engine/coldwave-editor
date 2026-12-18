/**
 * Whether a 3D game's handles of one tool stand on the picture: a picked thing, alone, the
 * game standing still, that tool in hand. While they do not, the handles' part is not there
 * at all, so it reads nothing (not the thing's values, not the camera of each picture) and
 * draws nothing again while the game plays.
 */
import { useEffect } from "react";
import { useTool, type Tool } from "./handles";
import { useAxes } from "./move3d";
import { is3D } from "./space";
import { useStudio } from "./store";

export function useHandlesOn(tool: Tool): boolean {
  const ready = useStudio((s) => is3D(s.components) && s.selection !== null && s.also.length === 0 && !s.playing);
  const held = useTool((s) => s.tool === tool);
  const on = held && ready;
  // The handles gone (another tool, another thing, the game playing): none is under the pointer.
  useEffect(() => {
    if (!on && useAxes.getState().hover) useAxes.setState({ hover: null });
  }, [on]);
  return on;
}
