import { beforeEach, describe, expect, it, vi } from "vitest";

const told: string[] = [];
let copies = true;
vi.mock("@/platform/ipc", async (actual) => ({
  ...(await actual<object>()),
  commands: {
    engineCopies: () => "copies",
    engineAgentInCopy: (on: boolean) => `in copy ${on}`,
  },
  call: async (req: string) => {
    if (req === "copies") {
      if (!copies) throw { message: 'E0412: there is no command or method named "copy.list".' };
      return { landing: 0, copies: [] };
    }
    told.push(req);
    return null;
  },
}));

const { useProject } = await import("@/platform/project");
const { chooseOwnCopy, useOwnCopy } = await import("@/features/agents/ownCopy");
const { watchOwnCopy } = await import("./ownCopy");

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const openGame = (root: string) =>
  useProject.setState({ project: { ...(useProject.getState().project ?? {}), root } as never });

describe("a new conversation in its own copy, remembered per game", () => {
  beforeEach(() => {
    told.length = 0;
    copies = true;
    localStorage.clear();
    useOwnCopy.setState({ offered: false, chosen: false });
  });

  it("is offered chosen again when the game it was chosen in opens again, and told to the host", async () => {
    openGame("/games/ballast");
    await chooseOwnCopy(true);
    expect(told).toEqual(["in copy true"]);
    useOwnCopy.setState({ offered: false, chosen: false });
    told.length = 0;
    const stop = watchOwnCopy();
    await settle();
    await settle();
    expect(useOwnCopy.getState()).toEqual({ offered: true, chosen: true });
    expect(told).toEqual(["in copy true"]);
    // Gone with the game: let go here and at the host, and still remembered for the game.
    stop();
    expect(useOwnCopy.getState()).toEqual({ offered: false, chosen: false });
    expect(told).toEqual(["in copy true", "in copy false"]);
    expect(JSON.parse(localStorage.getItem("coldwave.conversation.ownCopy")!)).toEqual({ "/games/ballast": true });
  });

  it("is not chosen in another game, nor where the engine makes no copies", async () => {
    openGame("/games/ballast");
    await chooseOwnCopy(true);
    openGame("/games/pong");
    useOwnCopy.setState({ offered: false, chosen: false });
    const stop = watchOwnCopy();
    await settle();
    expect(useOwnCopy.getState()).toEqual({ offered: true, chosen: false });
    stop();
    openGame("/games/ballast");
    copies = false;
    const again = watchOwnCopy();
    await settle();
    expect(useOwnCopy.getState()).toEqual({ offered: false, chosen: false });
    again();
  });

  it("is forgotten for the game once the person chooses the game itself", async () => {
    openGame("/games/ballast");
    await chooseOwnCopy(true);
    await chooseOwnCopy(false);
    expect(JSON.parse(localStorage.getItem("coldwave.conversation.ownCopy")!)).toEqual({});
  });
});
