// @vitest-environment jsdom
/**
 * An Inspector edit draws its own part again, not the thing's other parts: the values read back
 * after it keep every part that did not change (sharedValues.ts) and a part is drawn again only
 * when its own values change (DockedPart), and in it only the field that changed (Field). Counted
 * by the fields drawn, not timed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import fixture from "../../../e2e/fixtures/studio/arm-3d-r556.json";

const drawn = vi.hoisted(() => [] as string[]);
vi.mock("./InspectorField", async (original) => {
  const { memo } = await import("react");
  const real = await original<typeof import("./InspectorField")>();
  // The field as the Inspector has it, a memo, with each field it draws counted.
  type Memo = { type: (props: object) => unknown; compare: (a: object, b: object) => boolean };
  const field = real.Field as unknown as Memo;
  return {
    ...real,
    Field: memo((props: { component: string; name: string }) => {
      drawn.push(`${props.component}.${props.name}`);
      return field.type(props) as never;
    }, field.compare),
  };
});
// The rows drawn: each row of the Inspector draws whose hand changed it, at its end.
const rows = vi.hoisted(() => ({ drawn: 0 }));
vi.mock("./WhoChanged", async (original) => {
  const real = await original<typeof import("./WhoChanged")>();
  return {
    ...real,
    WhoChanged: (props: Parameters<typeof real.WhoChanged>[0]) => {
      rows.drawn++;
      return real.WhoChanged(props);
    },
  };
});
import { DockedPart } from "./InspectorPart";
import { usePartFolds } from "./parts";
import { sharedValues } from "./sharedValues";
import { useStudio } from "./store";

const schemas = fixture.components as EngineComponent[];
const PARTS = ["Transform", "Light", "Body"];
const valuesOf = (x: number): EngineComponentValues[] =>
  PARTS.map((name) => {
    const schema = schemas.find((c) => c.name === name)!;
    return {
      component: name,
      fields: schema.fields.map((f) => ({
        name: f.name,
        value: name === "Transform" && f.name === "x" ? ({ kind: "number", value: x } as typeof f.default) : f.default,
      })),
    };
  });

/** The docked Inspector's parts as ThingValues draws them: one for each part of the values held. */
function Parts() {
  const values = useStudio((s) => s.values);
  return values.map((c) => (
    <DockedPart key={c.component} values={c} schema={schemas.find((s) => s.name === c.component)} own={false} />
  ));
}

beforeEach(() => {
  useStudio.setState({ selection: "e0.0", entities: [], components: schemas, values: valuesOf(1), project: null });
  usePartFolds.setState({ chosen: Object.fromEntries(PARTS.map((name) => [name, true])) });
});
afterEach(cleanup);

describe("an Inspector edit", () => {
  it("draws the fields of the part it changed, and none of the thing's other parts", () => {
    render(<Parts />);
    const all = drawn.length;
    expect(all).toBeGreaterThan(20);
    drawn.length = 0;
    act(() => useStudio.setState({ values: sharedValues(useStudio.getState().values, valuesOf(5)) }));
    // Of the part it changed, only the field that changed.
    expect([...new Set(drawn)]).toEqual(["Transform.x"]);
    expect(drawn.length).toBeLessThan(all / 2);
  });

  it("draws the one row of two numbers that holds the field, not the part's other rows", () => {
    render(<Parts />);
    const all = rows.drawn;
    rows.drawn = 0;
    act(() => useStudio.setState({ values: sharedValues(useStudio.getState().values, valuesOf(5)) }));
    // Position (x, y, z): one of the rows drawn at first.
    expect(all).toBeGreaterThan(2);
    expect(rows.drawn).toBe(1);
  });

  it("draws nothing when the values read back list a part's fields in another order", () => {
    render(<Parts />);
    drawn.length = 0;
    const turned = valuesOf(1).map((part) => ({ ...part, fields: [...part.fields].reverse() }));
    act(() => useStudio.setState({ values: sharedValues(useStudio.getState().values, turned) }));
    expect(drawn).toEqual([]);
  });

  it("draws nothing when the values read back are the ones held", () => {
    render(<Parts />);
    drawn.length = 0;
    act(() => useStudio.setState({ values: sharedValues(useStudio.getState().values, valuesOf(1)) }));
    expect(drawn).toEqual([]);
  });
});
