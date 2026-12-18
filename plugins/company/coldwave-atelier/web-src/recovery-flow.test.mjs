import test from "node:test";
import assert from "node:assert/strict";
import { createDocument, serializeDocument } from "./core.mjs";
import { restoreReviewedRecord } from "./recovery-flow.mjs";
const document = createDocument("doc");
const record = {
  documentId: "doc",
  draftText: serializeDocument({ ...document, scene: { elements: [{ id: "recovered" }], assets: [] } }),
  revision: 4,
};
const state = { document, generation: "g", version: 3, frameId: "f" };

test("stale recovery reservation fails before any host document mutation", async () => {
  let commits = 0;
  await assert.rejects(
    restoreReviewedRecord({
      adapter: {
        snapshot: () => state,
        commit: () => {
          commits++;
        },
      },
      record,
      recovery: {
        reserve: async () => {
          const error = new Error("stale");
          error.code = "stale";
          throw error;
        },
      },
      resolveRecovery: async () => {},
    }),
    { code: "stale" },
  );
  assert.equal(commits, 0);
});

test("host conflict after reservation keeps the original durable draft reserved", async () => {
  const calls = [];
  await assert.rejects(
    restoreReviewedRecord({
      adapter: {
        snapshot: () => state,
        commit: async () => {
          calls.push("commit");
          throw new Error("host changed");
        },
      },
      record,
      recovery: {
        reserve: async (value, revision) => {
          calls.push("reserve");
          assert.equal(revision, 4);
          assert.equal(value.draftText, record.draftText);
          return { revision: 5 };
        },
        complete: async () => calls.push("complete"),
      },
      resolveRecovery: async () => calls.push("resolve"),
    }),
    /host changed/,
  );
  assert.deepEqual(calls, ["reserve", "commit"]);
});
