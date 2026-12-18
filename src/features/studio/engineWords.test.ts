import { afterEach, describe, expect, it } from "vitest";
import { setLocale, tx } from "@/platform/i18n";
import { engineSaid, enginesSaid } from "./engineWords";

const NOTHING_KEPT =
  "No earlier game is kept to play beside this one: nothing was accepted and the folder is not a repository.";

afterEach(() => setLocale("en"));

describe("the engine's own sentences", () => {
  it("name the engine a run was recorded with when it is another than the one that played it", () => {
    // r375's words of a game recorded on r294, as `frost test --json` said them.
    const said =
      "the game first goes another way between step 0 and step 256. The engine changed too: `replay` was written by engine 0.0.1 r294 and this is 0.0.1 r375. `frost changes 294` prints the 81 changes since";
    expect(enginesSaid(said)).toEqual({ was: "r294", now: "r375" });
    expect(enginesSaid("2653 steps to run checksum 7d2b, 4 shots the same")).toBeNull();
  });

  it("are said in the language chosen when the engine's words are known word for word", async () => {
    expect(engineSaid(NOTHING_KEPT, tx)).toBe(NOTHING_KEPT);
    await setLocale("zh");
    expect(engineSaid(NOTHING_KEPT, tx)).toBe(
      "没有留下更早的游戏来与这一个并排播放：什么都没有被接受过，这个文件夹也不是代码仓库。",
    );
  });

  it("are left as the engine said them when they are not known", async () => {
    await setLocale("zh");
    expect(engineSaid("The game as accepted cannot say where: its step 0 fails", tx)).toBe(
      "The game as accepted cannot say where: its step 0 fails",
    );
  });
});
