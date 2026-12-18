import { describe, expect, it } from "vitest";
import type { AgentEntry } from "@/bindings";
import { conversationRows, foldRequestRows, type ConversationRow } from "./conversationRows";
import { requestTitle } from "./RequestFolds";

const user = (text: string, sentMs: number): AgentEntry => ({
  type: "user",
  text,
  attachments: [],
  sentMs,
  doneMs: null,
});
const agent = (text: string): AgentEntry => ({ type: "agent", text });
const talk = (requests: number) =>
  conversationRows(
    Array.from({ length: requests }, (_, i) => [
      user(`Request ${i + 1}`, 1000 * (i + 1)),
      agent(`Answer ${i + 1}`),
    ]).flat(),
    0,
  );
const kinds = (rows: ConversationRow[]) => rows.map((row) => row.kind);

describe("a long conversation stays short", () => {
  it("leaves one request as it is", () => {
    expect(kinds(foldRequestRows(talk(1)))).toEqual(["entry", "entry"]);
  });

  it("folds every finished request to one line and keeps the current one open", () => {
    const rows = foldRequestRows(talk(3));
    expect(kinds(rows)).toEqual(["request", "request", "entry", "entry"]);
    expect(rows[0]).toMatchObject({ text: "Request 1", sentMs: 1000, untilMs: 2000 });
    expect((rows[0] as { rows: ConversationRow[] }).rows).toHaveLength(2);
  });

  it("puts the requests before the recent five under one line: 24 requests are 7 lines and the open one", () => {
    const rows = foldRequestRows(talk(24));
    expect(kinds(rows)).toEqual(["earlier", "request", "request", "request", "request", "request", "entry", "entry"]);
    expect((rows[0] as { requests: unknown[] }).requests).toHaveLength(18);
  });
});

describe("a folded request's line", () => {
  it("is the first line of what was asked, with tags as words", () => {
    expect(requestTitle("\n@Crawlers-2 turn back at ledges #at-0:21.0\nand more")).toBe(
      "Crawlers-2 turn back at ledges at-0:21.0",
    );
  });
});
