import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { call } from "@/platform/ipc";
import { useStudio } from "./store";
import { readModelPicture, useModelPicture } from "./modelPicture";
import { ViewerModel } from "./ViewerModel";

vi.mock("@/platform/ipc", () => ({
  call: vi.fn(),
  commands: { engineRead: (method: string, params: string) => ({ method, params }) },
}));
vi.mock("./assetsCooked", () => ({ useCooked: () => null, meshCount: () => 0 }));
const picture = { png: "engine-png", width: 640, height: 480 };
beforeEach(() => {
  vi.mocked(call).mockReset();
  useStudio.setState({ project: "/game/game.toml", info: null });
});
afterEach(cleanup);

it("asks the read door for the model and draws only the returned picture", async () => {
  vi.mocked(call).mockResolvedValue(JSON.stringify(picture));
  render(<ViewerModel path="box.glb" shown={{ say: vi.fn(), play: vi.fn() }} />);
  expect(await screen.findByRole("img", { name: "The model box.glb" })).toHaveAttribute(
    "src",
    "data:image/png;base64,engine-png",
  );
  expect(call).toHaveBeenCalledWith({
    method: "assets.picture",
    params: JSON.stringify({ path: "box.glb", width: 640, height: 480, yaw: 30, pitch: 20 }),
  });
  expect(screen.queryByText(/does not draw a model/)).toBeNull();
});

it("uses the older-engine words only for a missing command", async () => {
  vi.mocked(call).mockRejectedValue({ message: 'E0412: there is no command or method named "assets.picture".' });
  render(<ViewerModel path="box.glb" shown={{ say: vi.fn(), play: vi.fn() }} />);
  expect(await screen.findByText(/does not draw a model/)).toBeVisible();
  cleanup();
  vi.mocked(call).mockRejectedValue({ message: "E0201: no graphics device" });
  render(<ViewerModel path="box.glb" shown={{ say: vi.fn(), play: vi.fn() }} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("E0201: no graphics device");
  expect(screen.queryByText(/does not draw a model/)).toBeNull();
});

it("does not turn a malformed picture into an older-engine claim", async () => {
  vi.mocked(call).mockResolvedValue("{}");
  expect(await readModelPicture("box.glb")).toEqual({
    kind: "error",
    message: "The engine returned no model picture.",
  });
});

it("ignores late pictures after changing the file or project", async () => {
  let finish!: (value: string) => void;
  vi.mocked(call).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  vi.mocked(call).mockResolvedValue(JSON.stringify({ ...picture, png: "new" }));
  const { result, rerender } = renderHook(({ path }) => useModelPicture(path), { initialProps: { path: "old.glb" } });
  rerender({ path: "new.glb" });
  await waitFor(() => expect(result.current).toMatchObject({ url: "data:image/png;base64,new" }));
  finish(JSON.stringify(picture));
  await waitFor(() => expect(result.current).toMatchObject({ url: "data:image/png;base64,new" }));
  useStudio.setState({ project: null });
  await waitFor(() => expect(result.current).toBeNull());
});
