import { describe, expect, it } from "vitest";
import { onWrittenForThePerson, writingForThePerson, writtenForThePerson } from "./forThePerson";

describe("writing for the person", () => {
  it("holds whoever waits until the writing is done, then tells the listeners, failed or not", async () => {
    const seen: string[] = [];
    const off = onWrittenForThePerson(() => seen.push("written"));
    let finish!: (v: number) => void;
    const saving = writingForThePerson(new Promise<number>((done) => (finish = done)));
    const waited = writtenForThePerson().then(() => seen.push("asked"));
    await Promise.resolve();
    expect(seen).toEqual([]);
    finish(7);
    expect(await saving).toBe(7);
    await waited;
    expect(seen).toEqual(["written", "asked"]);

    await expect(writingForThePerson(Promise.reject(new Error("refused")))).rejects.toThrow("refused");
    expect(seen.at(-1)).toBe("written");
    off();
    await writtenForThePerson();
  });
});
