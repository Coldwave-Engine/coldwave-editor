// @vitest-environment jsdom
/**
 * A field asks whose hand changed it, and is drawn again only when that answer changes: an edit
 * of x (the person's own write) does not draw y again, and an agent's write of y does.
 */
import { act, cleanup, render } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn() }));

import { useChangedBy } from "./changedBy";
import { useHandWrites } from "./hands";
import { useParty, type Hand } from "./party";
import { useStudio } from "./store";

afterEach(cleanup);

const write = (field: string, step: number) => ({ entity: "hero", component: "Transform", field, step });

it("draws a field again when the answer of whose hand changed it changes, and only then", () => {
  useStudio.setState({ selection: "e1.0", entities: [{ id: "e1.0", name: "hero" }] as never });
  const person: Hand = { hand: 1, who: "You", kind: "person", last_write: write("x", 1) };
  const agent: Hand = { hand: 2, who: "Claude", kind: "agent", last_write: null };
  useParty.setState({ hands: [person, agent] });
  useHandWrites.setState({ writes: [] });
  // The field y, drawing whose hand changed it; each time it is drawn is counted by the profiler.
  function Y() {
    const by = useChangedBy("Transform", ["y"]);
    return <span>{by ? `${by.who} ${by.field}` : "nobody"}</span>;
  }
  let drawn = 0;
  const view = render(
    <Profiler id="y" onRender={() => drawn++}>
      <Y />
    </Profiler>,
  );
  drawn = 0;
  // The person edits x twice: each a write of theirs, a new list of hands and of writes.
  for (const step of [2, 3])
    act(() => {
      useParty.setState({ hands: [{ ...person, last_write: write("x", step) }, agent] });
      useHandWrites.setState({ writes: [{ hand: 1, what: "world.set", name: "hero", line: null, step, n: step }] });
    });
  expect(drawn).toBe(0);
  // An agent writes y: the field says so.
  act(() => useParty.setState({ hands: [person, { ...agent, last_write: write("y", 4) }] }));
  expect(drawn).toBe(1);
  expect(view.container.textContent).toBe("Claude y");
});
