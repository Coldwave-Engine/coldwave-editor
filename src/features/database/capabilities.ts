import type { DbDriver } from "@/platform/ipc";

/** Presentation guards only. The host validates every driver operation independently. */
export const isDataBrowser = (driver: DbDriver | undefined): boolean => driver === "redis" || driver === "couchbase";
export const hasSqlConsole = (driver: DbDriver | undefined): boolean => driver !== "redis";
export const hasTransactions = (driver: DbDriver | undefined): boolean =>
  driver !== "clickhouse" && !isDataBrowser(driver);
export const hasExplain = (driver: DbDriver | undefined): boolean => !isDataBrowser(driver);
