/**
 * Connections on the stubbed desktop, answered as the host answers them (ide-host
 * ops/engine/connections: the stub's row, its answers by seed from e2e/fixtures/studio/make, and
 * an MCP server asked tools/list as e2e/fixtures/stub-mcp.mjs answers it). Nothing here reaches a
 * network; neither does the host's own.
 */
import type { Page } from "@playwright/test";

/**
 * `stub: false` answers as a release build does: no stub. The real services are rows only, off
 * behind the switch (off), refusing in words when asked; Blender asks every time and is off.
 * Calls of the switch and of a real service are kept in `window.__real`.
 */
export async function stubConnections(page: Page, { stub: hasStub = true } = {}): Promise<void> {
  await page.evaluate((hasStub) => {
    const h = window.__ipc.handlers;
    const stub = {
      id: "stub",
      name: "stub",
      sort: "stub",
      makes: ["sheets", "pictures", "sounds"],
      reaches: "this editor's own, from files kept for it",
      costs: "stub · no cost",
      tools: [],
      on: true,
      off: null,
      asks: "never",
    };
    let real = false;
    const calls: unknown[] = [];
    (window as unknown as { __real: unknown[] }).__real = calls;
    const refusal = (name: string) =>
      real
        ? `No client for ${name} is built in this version of the editor: nothing is sent.`
        : "Off: the real-service switch is off, and nothing is sent until the owner turns it on.";
    const service = (name: string, makes: string[]) => ({
      id: `service:${name}`,
      name,
      sort: "service",
      makes,
      reaches: "a service on the network",
      costs: "the service's own price, said before each ask",
      tools: [],
      on: false,
      off: refusal(name),
      asks: "every time",
    });
    const blender = {
      id: "blender",
      name: "Blender",
      sort: "local",
      makes: ["models", "rigs"],
      reaches: "a tool on this computer, over MCP",
      costs: "free",
      tools: [],
      on: false,
      off: "Off: Blender asks every time, and this version of the editor does not call it.",
      asks: "every time",
    };
    const files: Record<string, string[]> = {
      sheets: ["spitter-1.png", "spitter-2.png", "spitter-3.png"],
      pictures: ["crate-1.png", "crate-2.png", "crate-3.png"],
      sounds: ["land-1.wav", "land-2.wav"],
    };
    const added: unknown[] = [];
    const file = "/Users/someone/Library/Application Support/coldwave/connections.toml";
    h.connections_list = () => ({
      file,
      connections: [
        ...(hasStub ? [stub] : []),
        service("fal", ["sheets", "pictures", "sounds"]),
        service("OpenRouter", ["pictures"]),
        service("Meshy", ["models"]),
        ...added,
        blender,
      ],
      real,
      spent: "0.00",
      stub: hasStub,
    });
    h.connections_real = ({ on }) => {
      calls.push({ cmd: "connections_real", on });
      real = on as boolean;
      return real;
    };
    h.connection_real_ask = ({ name }) => {
      calls.push({ cmd: "connection_real_ask", name });
      throw { kind: "invalid", message: refusal(name as string) };
    };
    h.connection_try = ({ kind, seed }) => {
      const all = files[kind as string];
      if (!all)
        throw { kind: "invalid", message: `The stub makes no ${String(kind)}: it makes sheets, pictures, sounds` };
      const name = all[(seed as number) % all.length]!;
      return { kind, seed, name, file: `/fixtures/make/${String(kind)}/${name}`, cost: "stub · no cost" };
    };
    const tools = [
      { name: "make_sheet", description: "A sprite sheet from words, rendered on this computer" },
      { name: "make_lods", description: "Levels of detail for a model" },
    ];
    h.connection_mcp_tools = ({ command, args }) => {
      if (command === "node" && String((args as string[])[0]).endsWith("stub-mcp.mjs")) return tools;
      throw { kind: "invalid", message: `${String(command)} did not answer as an MCP server: the stream ended` };
    };
    h.connection_mcp_add = ({ name, command, args }) => {
      h.connection_mcp_tools!({ command, args });
      const row = {
        id: `mcp:${String(name)}`,
        name,
        sort: "mcp",
        makes: [],
        reaches: "an MCP server you added",
        costs: "free",
        tools: tools.map((t) => t.name),
        on: true,
        off: null,
        asks: "never",
      };
      added.push(row);
      return row;
    };
  }, hasStub);
}

/**
 * Make with the stub, as the host answers it (ide-host ops/engine/make): the tries (the stub's
 * files by seed, read as pictures from the fixture files themselves), a try kept (its file put in
 * the stub game's folder and its note written beside it, readable as text), and the credits.
 * Calls are kept in `window.__made`.
 */
export async function stubMake(page: Page): Promise<void> {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "studio", "make");
  const pictures: Record<string, string> = {};
  // Each try seen in the game, six pictures four steps apart, as the pinned engine drew them
  // (ide-host make.rs, the test each_try_is_drawn_by_its_own_copy_of_the_game, with
  // COLDWAVE_SEEN_OUT).
  const seen = [1, 2, 3].map((n) =>
    [0, 1, 2, 3, 4, 5].map((k) => readFileSync(join(dir, "seen", `${n}-${k}.png.b64`), "utf8").trim()),
  );
  for (const kind of ["sheets", "pictures"])
    for (const name of readdirSync(join(dir, kind)))
      pictures[`/fixtures/make/${kind}/${name}`] =
        `data:image/png;base64,${readFileSync(join(dir, kind, name)).toString("base64")}`;
  await page.evaluate(
    async ({ pictures, seen }) => {
      const projectPath = "/src/platform/project.ts";
      const { useProject } = await import(/* @vite-ignore */ projectPath);
      const root: string = useProject.getState().project.root;
      const h = window.__ipc.handlers;
      const made: Record<string, unknown>[] = [];
      const notes: Record<string, string> = {};
      // The picked try live: which try's copy is served, following the game (null: none).
      const live = { served: null as number | null };
      (window as unknown as { __live: typeof live }).__live = live;
      (window as unknown as { __made: Record<string, unknown>[] }).__made = made;
      const files: Record<string, string[]> = {
        sheets: ["spitter-1.png", "spitter-2.png", "spitter-3.png"],
        pictures: ["crate-1.png", "crate-2.png", "crate-3.png"],
        sounds: ["land-1.wav", "land-2.wav"],
      };
      h.make_tries = ({ kind, seeds }) => {
        made.push({ cmd: "make_tries", kind, seeds });
        return (seeds as number[]).map((seed) => {
          const all = files[kind as string]!;
          const name = all[seed % all.length]!;
          return { kind, seed, name, file: `/fixtures/make/${String(kind)}/${name}`, cost: "stub · no cost" };
        });
      };
      const readImage = h.fs_read_image!;
      h.fs_read_image = (args) => pictures[args.path as string] ?? readImage(args);
      h.make_keep = ({ from, path, note }) => {
        made.push({ cmd: "make_keep", from, path, note });
        // Kept, the try is the game's own: the host ends its live copy.
        live.served = null;
        h.fs_copy!({ from, to: `${root}/${String(path)}` });
        const n = note as Record<string, unknown>;
        notes[`${root}/${String(path)}.from.toml`] =
          `# Written by the editor when you kept this try: what was asked, the try and its seed, and the file as it came.\nasked = "${String(n.asked)}"\nby = "stub"\ncame = "sha256:${"0".repeat(64)}"\ncost = "stub · no cost"\nseed = ${String(n.seed)}\nservice = "stub"\ntry = ${String(n.try)}\n`;
        return { path, noteFile: `${String(path)}.from.toml`, came: `sha256:${"0".repeat(64)}` };
      };
      const readText = h.fs_read_text!;
      h.fs_read_text = (args) => notes[args.path as string] ?? readText(args);
      // The game's undo stack, as the host notes a step before anything is written.
      h.engine_files_step ??= () => 1;
      h.engine_step_what ??= () => true;
      h.engine_steps_list ??= () => [];
      const frame = (png: string, step: number) => ({
        step,
        width: 960,
        height: 540,
        png,
        ms: null,
        sentAt: null,
        view: null,
      });
      h.make_tries_seen = ({ path, files }) => {
        made.push({ cmd: "make_tries_seen", path, files });
        const at = window.__studio?.step ?? 0;
        return (files as string[]).map((_, i) => ({
          frames: seen[i % seen.length]!.map((png, k) => frame(png, at + 4 * k)),
          every: 4,
          ms: 900,
        }));
      };
      h.make_seen_live = ({ file }) => {
        made.push({ cmd: "make_seen_live", file });
        const n = (files.sheets ?? []).findIndex((name) => String(file).endsWith(name));
        live.served = n;
        return frame(seen[Math.max(0, n) % seen.length]![0]!, window.__studio?.step ?? 0);
      };
      h.make_seen_follow = () => {
        if (live.served === null) throw { kind: "unavailable", message: "No try is live in the game" };
        const step = window.__studio?.step ?? 0;
        return frame(seen[live.served % seen.length]![Math.floor(step / 4) % 6]!, step);
      };
      h.make_seen_stop = () => {
        made.push({ cmd: "make_seen_stop" });
        const was = live.served !== null;
        live.served = null;
        return was;
      };
      h.engine_credits = () =>
        "Where every file of this game came from, and its licence.\n\ngame.toml — made by hand for this game\nart/slime.png — brought in from a model pack from a friend · no licence given\n";
      h.engine_credits_write = ({ text }) => {
        made.push({ cmd: "engine_credits_write", text });
        return `${root}/export/credits.txt`;
      };
    },
    { pictures, seen },
  );
}
