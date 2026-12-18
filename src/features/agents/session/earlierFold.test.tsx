import { setChromeFilter } from "@/workbench/chromeFilter";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EarlierFold } from "./RequestFolds";
import type { ConversationRow, RequestRow } from "./conversationRows";

const request = (index: number, sentMs: number, untilMs: number): RequestRow => ({
  kind: "request",
  index,
  text: `request ${index}`,
  sentMs,
  untilMs,
  rows: [],
});

let remove = () => {};
afterEach(() => {
  remove();
  cleanup();
});

describe("the line that stands for the earlier requests", () => {
  const row: Extract<ConversationRow, { kind: "earlier" }> = {
    kind: "earlier",
    index: 0,
    requests: [request(0, 1000, 2000), request(1, 2000, 3000), request(2, 3000, 4000), request(3, 4000, 5000)],
  };

  it("counts what was kept and what was put back, and says what it spans", () => {
    // Two kept, one put back, one with no change to decide.
    const outcome: Record<number, boolean | undefined> = { 1000: true, 2000: false, 3000: true };
    remove = setChromeFilter({
      conversation: {
        newTitle: "",
        prompt: "",
        scope: false,
        requestNote: (sentMs) => {
          const kept = sentMs === null ? undefined : outcome[sentMs];
          return kept === undefined ? undefined : { text: "", kept };
        },
      },
    });
    render(
      <EarlierFold row={row} offset={0}>
        <p>the requests</p>
      </EarlierFold>,
    );
    expect(screen.getByText("2 kept, 1 put back")).toBeTruthy();
    const line = screen.getByText("Earlier, 4 requests").closest("summary")!;
    // A mark on the game's rail opens it for a request inside this span.
    expect(line.dataset.earlierFrom).toBe("1000");
    expect(line.dataset.earlierUntil).toBe("5000");
    // Closed until then: its requests are not drawn.
    expect(screen.queryByText("the requests")).toBeNull();
  });

  it("says nothing of outcomes where no request had one", () => {
    remove = setChromeFilter({ conversation: { newTitle: "", prompt: "", scope: false } });
    render(
      <EarlierFold row={row} offset={0}>
        <p>the requests</p>
      </EarlierFold>,
    );
    expect(screen.queryByText(/kept|put back/)).toBeNull();
  });
});
