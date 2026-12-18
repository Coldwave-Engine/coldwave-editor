/**
 * A copy that changed a picture. The engine counts no lines of a file that is not text:
 * in its list of copies such a file has null where a text has its first line and its counts.
 * Party lists the copy all the same, the picture named bare beside the text with its counts.
 */
import { expect, stubDesktop, test } from "./fixtures";
import { RECORDED_AT, stubCopies } from "./copiesFixture";
import { stubHands } from "./handsFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test("Party lists a copy that changed a picture: the picture with no counts, the text with its own", async ({
  workbench: page,
}) => {
  await page.clock.setFixedTime(new Date((RECORDED_AT + 3600) * 1000));
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await stubHands(page, [{ hand: 1, who: "agent-a", kind: "agent", tag: "agent-a" }]);
  await stubCopies(page);
  await page.evaluate(async () => {
    // As the engine lists a file that is not text: its line and both counts are null.
    const h = window.__ipc.handlers;
    const listed = h.engine_copies!;
    h.engine_copies = (args) => {
      const said = listed(args) as { copies: { copy: string; files: Record<string, unknown>[] }[] };
      return {
        ...said,
        copies: said.copies.map((copy) =>
          copy.copy === "lip"
            ? { ...copy, files: [...copy.files, { path: "art/note.png", line: null, added: null, removed: null }] }
            : copy,
        ),
      };
    };
    const path = "/src/features/studio/party.ts";
    (await import(/* @vite-ignore */ path)).showParty();
  });
  const lip = page.locator('[data-copy="lip"]');
  await expect(lip).toContainText("demo.toml:45 +1 −1 · art/note.png");
  await expect(lip).not.toContainText("null");
  await expect(page.getByTestId("copies").locator("[data-copy]")).toHaveCount(3);
});
