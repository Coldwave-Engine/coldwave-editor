/**
 * Before the game leaves for the web, Fusion's check among the export's (ExportView.tsx): the page
 * runs the game's C# as Fusion's one module, with no .NET, when every script has a class marked
 * `[FusionCompile]` and no line of them is refused; each refused line is listed, one click from
 * it. A game with a script not marked goes to the page with .NET's runtime beside the player:
 * said, as a caution, with each such script a click away. Only for a game in C#, and for the web.
 */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Check } from "./ExportCheck";
import { isRefusal, refusalOf } from "./fusion";
import { useFusion } from "./fusionStore";
import { projectFolder, relativeTo } from "./model";
import { useShip, type Target } from "./ship";
import { useStudio } from "./store";
import own from "./Fusion.module.css";

type Said = "refused" | "fusion" | "asked" | "dotnet" | null;

/** What Fusion's check says of the game for `target`: nothing for a game with no C# or for this computer. */
function useSaid(target: Target): Said {
  const game = useFusion((s) => s.game);
  const refused = useStudio((s) => s.check.some(isRefusal));
  if (!game || target !== "web") return null;
  if (refused) return "refused";
  if (game.asked === "dotnet") return "asked";
  return game.scripts.every((s) => game.marked.includes(s)) ? "fusion" : "dotnet";
}

/**
 * How Fusion's check counts in the export's "N of M": a pass or a failure is one more check, a
 * caution is not counted, as the engine's warnings are not.
 */
export function useFusionCounted(target: Target): { shown: number; passed: number } {
  const said = useSaid(target);
  const counted = said === "refused" || said === "fusion" || said === "asked";
  return { shown: counted ? 1 : 0, passed: counted && said !== "refused" ? 1 : 0 };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function FusionCheck() {
  const tx = useTx();
  const target = useShip((s) => s.target);
  const said = useSaid(target);
  const game = useFusion((s) => s.game);
  const module = useFusion((s) => s.module);
  const check = useStudio((s) => s.check);
  const project = useStudio((s) => s.project);
  if (!said || !game || !project) return null;
  const folder = projectFolder(project);
  const name = (file: string) => relativeTo(folder, file) ?? file;
  const go = (file: string, line: number) => void executeAction("studio.problems.open", { file, line });
  if (said === "refused") {
    const refusals = check.filter(isRefusal);
    const lines = new Set(refusals.map((p) => `${p.file}:${p.line}`)).size;
    return (
      <Check state="fail" title={lines === 1 ? tx("Fusion refuses a line") : tx`Fusion refuses ${lines} lines`}>
        {tx(
          "The page runs every marked class as Fusion's module, with no .NET, and these lines are not in Fusion. Change them, or take the class's mark off and .NET runs it.",
        )}
        <span className={own.places} role="list">
          {refusals.map((p, i) => {
            const what = refusalOf(p.message)?.what.replace(/`/g, "") ?? p.message;
            const place = `${name(p.file ?? project)}:${(p.line ?? 0) + 1}`;
            return (
              <button
                key={i}
                type="button"
                role="listitem"
                className={own.place}
                data-fusion-place={place}
                onClick={() => go(p.file ?? project, p.line ?? 0)}
              >
                <span className={own.placeAt}>{place}</span>
                <span className={own.placeWhat}>{tx`${capital(what)} is not in Fusion`}</span>
              </button>
            );
          })}
        </span>
      </Check>
    );
  }
  if (said === "asked")
    return (
      <Check state="pass" title={tx(".NET in the page, as asked")}>
        {tx(
          'The project asks for .NET (`[csharp] fusion = "dotnet"`): the page carries .NET\'s runtime for the browser beside the player.',
        )}
      </Check>
    );
  if (said === "fusion") {
    const names = game.scripts.map(name).join(", ");
    const loops = module?.loops ?? [];
    const [wide, all] = [loops.filter((l) => l.wide).length, loops.length];
    const bytes = module ? module.moduleBytes.toLocaleString("en-US") : null;
    return (
      <Check state="pass" title={tx("Fusion compiles it")} small={bytes && tx`${bytes} bytes`}>
        {bytes
          ? tx`${names} go to the page as one module of ${bytes} bytes, with no .NET.`
          : tx`${names} go to the page as one module, with no .NET.`}
        {loops.length > 0 && <> {tx`${wide} of ${all} loops run four rows at a time.`}</>}
      </Check>
    );
  }
  const unmarked = game.scripts.filter((s) => !game.marked.includes(s));
  return (
    <Check state="warn" title={tx(".NET in the page")}>
      {tx(
        "These scripts have no class marked [FusionCompile], so the page carries .NET's runtime for the browser beside the player. Mark every script's classes for Fusion's one small module.",
      )}
      <span className={own.places} role="list">
        {unmarked.map((file) => (
          <button
            key={file}
            type="button"
            role="listitem"
            className={own.place}
            data-fusion-place={name(file)}
            onClick={() => go(file, 0)}
          >
            <span className={own.placeAt}>{name(file)}</span>
          </button>
        ))}
      </span>
    </Check>
  );
}
