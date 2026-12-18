import { describe, expect, it, vi } from "vitest";
import { hasExplain, hasSqlConsole, hasTransactions } from "./capabilities";
import { statementStarters } from "./sql/dialect";
import { bindConsole, explainConsole, finishTransaction, loadCompletion, setManualCommit, useDatabase } from "./store";
import { commands } from "@/platform/ipc";

describe("data driver action guards", () => {
  it.each(["redis", "couchbase"] as const)(
    "does not dispatch SQL metadata, explain or transaction requests for %s",
    async (driver) => {
      const calls = [
        vi.spyOn(commands, "dbCompletion"),
        vi.spyOn(commands, "dbExplain"),
        vi.spyOn(commands, "dbSetManualCommit"),
        vi.spyOn(commands, "dbFinishTransaction"),
      ];
      useDatabase.setState({ sources: [{ id: "data", driver }], consoles: {}, manualCommit: new Set() });
      bindConsole("data.sql", "data");
      expect(await loadCompletion("data")).toBeNull();
      await explainConsole("data.sql", "SELECT 1", 0, 0);
      await setManualCommit("data", true);
      expect(await finishTransaction("data", true)).toBe(false);
      calls.forEach((call) => {
        expect(call).not.toHaveBeenCalled();
        call.mockRestore();
      });
      expect(hasTransactions(driver)).toBe(false);
      expect(hasExplain(driver)).toBe(false);
      expect(hasSqlConsole(driver)).toBe(driver === "couchbase");
      expect(statementStarters(driver)).toEqual(driver === "redis" ? [] : ["SELECT", "WITH"]);
    },
  );
  it("retains PostgreSQL transactions and ClickHouse explain with their existing limitations", () => {
    expect(hasTransactions("postgres")).toBe(true);
    expect(hasExplain("postgres")).toBe(true);
    expect(hasTransactions("clickhouse")).toBe(false);
    expect(hasExplain("clickhouse")).toBe(true);
  });
});
