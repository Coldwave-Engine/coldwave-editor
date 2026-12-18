/**
 * The stubbed engine's `world.query`, beside `stubGameFiles` and installed by it: the things
 * by their parts as the pinned engine answers them, `total` of all that match and at
 * most `limit` rows, each with the fields asked for. It is answered over the things and the
 * values this window's engine has when asked (`engine_entities`, `engine_entity`), so a spec
 * that gives its engine other things is answered about those. The editor asks it what the
 * game's things are made of, by the part and never by the thing (`thingParts.ts`).
 */
import type { Page } from "@playwright/test";

export async function stubWorldQuery(page: Page) {
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const read = h.engine_read!;
    type Values = { component: string; fields: { name: string; value: { value: unknown } }[] }[];
    h.engine_read = (args) => {
      if (args.method !== "world.query") return read(args);
      const asked = JSON.parse((args.params as string) || "{}") as Record<string, unknown>;
      const list = (name: string) => (Array.isArray(asked[name]) ? (asked[name] as string[]) : []);
      return (async () => {
        const things = (await h.engine_entities!({})) as { id: string; name: string | null }[];
        const found: { id: string; name: string | null; components: Record<string, Record<string, unknown>> }[] = [];
        for (const { id, name } of things) {
          const values = (await h.engine_entity!({ entity: id })) as Values;
          const part = (name: string) => values.find((c) => c.component === name);
          if (!list("with").every(part) || list("without").some(part)) continue;
          // Left out, the fields are every field of the parts asked for.
          const fields = asked.fields === undefined ? list("with") : list("fields");
          const components: Record<string, Record<string, unknown>> = {};
          for (const field of fields) {
            const [component, only] = field.split(".");
            for (const f of part(component!)?.fields ?? [])
              if (only === undefined || f.name === only) (components[component!] ??= {})[f.name] = f.value.value;
          }
          found.push({ id, name, components });
        }
        const limit = typeof asked.limit === "number" ? asked.limit : 100;
        return JSON.stringify({ step: window.__studio.step, total: found.length, entities: found.slice(0, limit) });
      })();
    };
  });
}
