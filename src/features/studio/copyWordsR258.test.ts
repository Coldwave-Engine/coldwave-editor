import { expect, it } from "vitest";
import recorded from "../../../e2e/fixtures/studio/copies-r556.json";
import { refusedWords } from "./copyWords";

it("keeps the file and line explanation for the recorded field conflict, with the engine's values behind Why", () => {
  const conflict = recorded.steps.find((step) => step.method === "copy.land" && step.params.copy === "wider")!;
  const message = conflict.answer.message!;
  expect(refusedWords("land", message)).toEqual({
    state: "refused",
    word: "Not landed",
    short: "line 45 of demo.toml changed on both sides since this copy began",
    why: message,
  });
});
