// @vitest-environment jsdom
/** What follows where the picture lies is not drawn again by a playing game's pictures of one size. */
import { act, cleanup, render } from "@testing-library/react";
import { Profiler, useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn() }));

import { usePlaced } from "./Rulers";
import { useStudio } from "./store";

afterEach(cleanup);

function Follows() {
  const [stage, pic] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const placed = usePlaced(stage, pic);
  return (
    <div ref={stage}>
      <div ref={pic}>{placed ? `${placed.width}` : "unplaced"}</div>
    </div>
  );
}

it("draws again for a picture of another size, not for each picture of the same size", async () => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  useStudio.setState({ picture: { width: 320, height: 180 } });
  let drawn = 0;
  render(
    <Profiler id="follows" onRender={() => drawn++}>
      <Follows />
    </Profiler>,
  );
  act(() => vi.advanceTimersToNextFrame());
  drawn = 0;
  for (let i = 0; i < 30; i++)
    act(() => {
      useStudio.setState({ picture: { width: 320, height: 180 } });
      vi.advanceTimersToNextFrame();
    });
  expect(drawn).toBe(0);
  act(() => {
    useStudio.setState({ picture: { width: 640, height: 360 } });
    vi.advanceTimersToNextFrame();
  });
  expect(drawn).toBeGreaterThan(0);
  vi.useRealTimers();
});
