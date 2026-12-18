/**
 * Under the picked thing's C# script in the Inspector, one line: which way runs it here, in a web
 * page and on export, as the engine's own rules decide (fusion.ts), or the line Fusion refuses that
 * stops it, one click from that line. Nothing for a script in Luau.
 */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import { isRefusal, routesOf, type Routes } from "./fusion";
import { useFusion } from "./fusionStore";
import { projectFolder, relativeTo } from "./model";
import { Folding } from "./InspectorGroups";
import { useStudio } from "./store";
import studio from "./Studio.module.css";
import look from "./PartLook.module.css";
import own from "./Fusion.module.css";

export function FusionRoute({ file }: { file: string }) {
  const tx = useTx();
  const game = useFusion((s) => s.game);
  const check = useStudio((s) => s.check);
  const project = useStudio((s) => s.project);
  if (!game || !project || !/\.cs$/.test(file)) return null;
  const folder = projectFolder(project);
  const path = `${folder}/${file}`;
  if (!game.scripts.includes(path)) return null;
  const routes = routesOf(path, game, check);
  const refusal = check.find((p) => isRefusal(p) && p.file === path) ?? check.find(isRefusal);
  const place = refusal?.file ? `${relativeTo(folder, refusal.file) ?? refusal.file}:${(refusal.line ?? 0) + 1}` : null;
  const open = () =>
    refusal?.file &&
    void executeAction("studio.why.open", {
      file: relativeTo(folder, refusal.file) ?? refusal.file,
      line: (refusal.line ?? 0) + 1,
    });
  const said = (r: Routes) => {
    const here = r.here === "fusion" ? tx("Fusion") : r.here === "ahead" ? tx("Native AOT") : tx(".NET");
    const web = r.web === "fusion" ? tx("Fusion") : tx(".NET");
    const out =
      r.export === "fusion"
        ? tx("Fusion native")
        : r.export === "either"
          ? tx("Fusion native where it compiles whole")
          : tx("Native AOT");
    return tx`${here} here · ${web} on the web · ${out} on export`;
  };
  if (routes.web === "refused" && place) {
    return (
      <p className={own.route} data-fusion-route="refused" role="status">
        <Icon name="warn" small className={own.routeWarn} />
        <span>
          {routes.refused !== null ? tx("Fusion refuses") : tx("Not ready for the web: Fusion refuses")}{" "}
          <button type="button" className={look.link} onClick={open}>
            {place}
          </button>
        </span>
      </p>
    );
  }
  // An exported game's script that Fusion compiled: only how it runs here is its own to say.
  if (game.described.includes(path)) {
    return (
      <p className={own.route} data-fusion-route="exported" role="status">
        <Icon name="okc" small className={own.routeOk} />
        <span>
          {routes.here === "fusion"
            ? tx("Fusion here: the export's own machine code")
            : tx("Compiled by Fusion at export: its description stands in its place")}
        </span>
      </p>
    );
  }
  const kind = routes.web === "fusion" ? "fusion" : "dotnet";
  return (
    <p className={own.route} data-fusion-route={kind} role="status" title={routes.said ?? undefined}>
      <Icon name="okc" small className={kind === "fusion" ? own.routeOk : own.routeQuiet} />
      <span>
        {said(routes)}
        {!game.marked.includes(path) && <> · {tx("no class of it is marked [FusionCompile]")}</>}
      </span>
    </p>
  );
}

/**
 * The game's C# scripts in the Inspector with nothing picked: each script, one click from its
 * text, and under it which way runs it here, in a web page and on export, or the line Fusion
 * refuses. The engine says no thing's script for a game in C#, so the game says them all.
 */
export function FusionScripts() {
  const tx = useTx();
  const game = useFusion((s) => s.game);
  const project = useStudio((s) => s.project);
  if (!game || !project || !game.scripts.length) return null;
  const folder = projectFolder(project);
  const names = game.scripts.map((path) => relativeTo(folder, path) ?? path);
  return (
    <Folding name="group:csharp" title={tx("C#")} sum={names.join(" · ")} openAtRest>
      {names.map((file) => (
        <div key={file} data-fusion-script={file}>
          <div className={studio.kv}>
            <span className={studio.kvName}>{tx("Script")}</span>
            <span className={studio.kvValue}>
              <button
                type="button"
                className={look.link}
                title={tx("Show in Code")}
                onClick={() => void executeAction("studio.why.open", { file, line: 1 })}
              >
                {file}
              </button>
            </span>
            <span />
          </div>
          <FusionRoute file={file} />
        </div>
      ))}
    </Folding>
  );
}
