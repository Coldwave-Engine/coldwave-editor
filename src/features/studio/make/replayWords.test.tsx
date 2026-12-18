/** Every sentence of ours is in the person's language: a template is found by its shape. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@/platform/i18n";
import en from "@/platform/locales/text/en.json";
import zh from "@/platform/locales/text/zh.json";

vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
import { Tries } from "./Tries";
import { useMake } from "./makeStore";

afterEach(async () => {
  cleanup();
  await setLocale("en");
});

it("says which step is replayed in Chinese too", async () => {
  await setLocale("zh");
  useMake.setState({ made: [], replay: { steps: [{ step: 2, path: "art/slime.png" }] } } as never);
  render(<Tries forWhat={null} onKeep={() => {}} />);
  expect(screen.getByText(/正在重做步骤 2/)).toBeVisible();
  expect(screen.queryByText(/Replaying step/)).toBeNull();
});
// Upstream's own sentence with the same fault, in upstream's file: not ours to reword.
const UPSTREAMS = ['Run configuration "{selection.name}" is unavailable.'];
it("has no template whose place is not one plain name: the catalog would never find it", () => {
  for (const catalog of [en, zh]) {
    const dotted = Object.keys(catalog).filter((key) =>
      (key.match(/\{[^{}\s]+\}/g) ?? []).some((place) => !/^\{\w+\}$/.test(place)),
    );
    expect(dotted.filter((key) => !UPSTREAMS.includes(key))).toEqual([]);
  }
});
