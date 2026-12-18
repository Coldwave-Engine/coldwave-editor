/**
 * The places "The editor's own speed" names survive the production build: the count names a part
 * by its label, never by its function's name, which the build makes up; and the parts that draw
 * again most carry their labels.
 */
import { memo } from "react";
import { afterEach, describe, expect, it } from "vitest";
import probe from "../../../src-tauri/src/measure_probe.js?raw";
import { EditsLine } from "./stageParts";
import { ThingsList } from "./ThingsList";
import { SceneView } from "./SceneView";
import { PictureCamera } from "./stageParts";
import { Stats } from "./ThreadStats";
import { placeOf, placed } from "./placeNames";
import { theCount } from "./selfCount";

interface Fiber {
  flags: number;
  subtreeFlags: number;
  child: Fiber | null;
  sibling: Fiber | null;
  stateNode: unknown;
  type?: unknown;
  elementType?: unknown;
}
type Hook = { onCommitFiberRoot(id: number, root: { current: Fiber }): void };
const w = window as unknown as { __coldwaveCount?: unknown; __REACT_DEVTOOLS_GLOBAL_HOOK__?: Hook };

const fiber = (more: Partial<Fiber>): Fiber => ({
  flags: 0,
  subtreeFlags: 0,
  child: null,
  sibling: null,
  stateNode: null,
  ...more,
});

/** Where the count says a part of `type` (its fiber's element type `elementType`) under test id `at` was drawn. */
function placeCounted(at: string, type: unknown, elementType: unknown = type): string {
  delete w.__coldwaveCount;
  new Function(probe)();
  const count = theCount()!;
  count.watch(true);
  const el = document.createElement("div");
  el.dataset.testid = at;
  document.body.append(el);
  const part = fiber({ flags: 1, type, elementType, child: fiber({ stateNode: el }) });
  w.__REACT_DEVTOOLS_GLOBAL_HOOK__!.onCommitFiberRoot(1, { current: fiber({ subtreeFlags: 1, child: part }) });
  return Object.keys(count.read().tops)[0]!;
}

afterEach(() => {
  delete w.__coldwaveCount;
  document.body.innerHTML = "";
});

describe("the places of the editor's own speed", () => {
  it("names a part by its label and never by the name the build gave its function", () => {
    // What a production build makes of `function Stage()`.
    const ve = () => null;
    expect(placeCounted("studio-surface", ve)).toBe("studio-surface");
    placed({ Stage: ve });
    expect(placeCounted("studio-surface", ve)).toBe("studio-surface Stage");
    // A memo's fiber has the memo as its element type and the function as its type.
    const Ke = () => null;
    placed({ EditsLine: Ke });
    expect(placeCounted("studio-thread", Ke, memo(Ke))).toBe("studio-thread EditsLine");
  });

  it("finds the place a person knows from a test id or a label", () => {
    expect(placeOf("studio-surface Stage")).toBe("view");
    // The label first: the timeline is drawn inside the game's view.
    expect(placeOf("studio-surface Time")).toBe("timeline");
    expect(placeOf("div EditsLine")).toBe("timeline");
    expect(placeOf("studio-inspector Field")).toBe("inspector");
    expect(placeOf("studio-stats")).toBe("foot");
    expect(placeOf("ve")).toBeNull();
  });

  it("labels the parts that draw again most, so the labels are in the production build", () => {
    expect((Stats as { displayName?: string }).displayName).toBe("Stats");
    expect((ThingsList as { displayName?: string }).displayName).toBe("ThingsList");
    expect((SceneView as { displayName?: string }).displayName).toBe("SceneView");
    expect((PictureCamera as { displayName?: string }).displayName).toBe("PictureCamera");
    // The stage's memo of the edits line: the function inside carries the label.
    expect((EditsLine as unknown as { type: { displayName?: string } }).type.displayName).toBe("EditsLine");
  });
});
