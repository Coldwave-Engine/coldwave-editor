/** One Light row, with the engine's lights and haze on the same percentage scale. */
import { useTx } from "@/platform/i18n";
import { tx } from "@/platform/i18n";
import type { PixelDrawn as Drawn, PixelLight } from "./pixelDrawn";
import { T } from "@/ui/T";
import said from "@/ui/kit/Said.module.css";
import own from "./PixelCard.module.css";

/** The engine's words for how it draws (its shading, its colour curve, its passes): for its reader, under Details. */
const DRAWING_WORDS =
  /harmonic|phase|convolv|\bACES\b|tone ?map|BRDF|\bSH\b|\[render\]|shadow map|float|atmospher|lambert|GGX|irradiance|cosine|fresnel/i;

/** Whether the engine's sentence speaks of how it draws, not of what a person sees. */
export function drawingWords(why: string | undefined): boolean {
  return !!why && DRAWING_WORDS.test(why);
}

/** What a light of `kind` is, in a person's words, where the engine's sentence is of how it is drawn. */
function plainKind(kind: string | undefined): string {
  switch (kind) {
    case "sun":
      return tx("the sun's light");
    case "sky":
    case "ambient":
      return tx("the sky's light, everywhere");
    case "reflection":
      return tx("the sky, mirrored");
    case "glow":
      return tx("its own glow");
    default:
      return "";
  }
}

function reason(why: string | undefined): string {
  if (!why) return "";
  const point = /^([\d.]+) away, ([\d.]+) of its light left there$/.exec(why);
  if (point) {
    const distance = point[1]!,
      remaining = Math.round(Number(point[2]) * 100);
    return tx`${distance} m, ${remaining}% of its light left`;
  }
  const haze = /^([\d.]+) away: ([\d.]+) of the way into the horizon \(the haze is from ([\d.]+) to ([\d.]+)\)$/.exec(
    why,
  );
  if (haze) {
    const distance = haze[1]!,
      from = haze[3]!,
      to = haze[4]!;
    return tx`${distance} m, haze from ${from} to ${to} m`;
  }
  // The engine's words are for its reader: a name in backticks is a name in the editor.
  return why.replace(/`([^`]*)`/g, "$1");
}

/** At most this many lights are named in a group of the ones that give nothing; the rest are counted. */
const NAMED_AT_MOST = 4;

/**
 * Why a light gives nothing, in a few words: the engine's long sentence for a lamp it did not
 * draw ("not drawn: a picture lights the 16 point and spot lights …") is one reason, said once
 * for every lamp it is said of (the sentence again for each lamp).
 */
function nothingReason(why: string | undefined): string {
  if (!why) return "";
  if (/^not drawn\b/.test(why)) {
    const most = /lights the (\d+) point and spot lights/.exec(why)?.[1];
    return most ? tx`off now, out of view, or not among the ${most} lit at once` : tx("off now or out of view");
  }
  return reason(why);
}

/** The lights that give nothing, a group a reason: "ember_1_glow, ember_4_glow and 6 more (off now, …)". */
export function nothingSaid(lights: readonly PixelLight[], named: (light: PixelLight) => string): string {
  const groups = new Map<string, string[]>();
  for (const light of lights) {
    const why = nothingReason(light.why);
    groups.set(why, [...(groups.get(why) ?? []), named(light)]);
  }
  return [...groups]
    .map(([why, lit]) => {
      const names = lit.slice(0, NAMED_AT_MOST).join(", ");
      const count = lit.length - NAMED_AT_MOST;
      const all = count > 0 ? tx`${names} and ${count} more` : names;
      return why ? `${all} (${why})` : all;
    })
    .join("; ");
}

export function PixelLighting({ drawn }: { drawn: Drawn }) {
  const tx = useTx();
  const kinds: Record<string, string> = {
    sky: tx("Sky"),
    sun: tx("Sun"),
    point: tx("Point"),
    spot: tx("Spot"),
    ambient: tx("Ambient"),
    // r258: the sky mirrored by metal, and the surface's own emission.
    reflection: tx("Reflection"),
    glow: tx("Glow"),
    haze: tx("Haze"),
  };
  const named = (light: PixelLight) =>
    light.kind === "haze"
      ? tx("Haze")
      : (light.name ?? (light.kind ? (kinds[light.kind] ?? light.kind) : tx("Not known")));
  const all = drawn.light ?? [];
  // The light that lights the pixel leads; haze, which takes light away, stays last.
  const lights = all
    .filter((light) => light.share !== 0)
    .sort((a, b) => Number(a.kind === "haze") - Number(b.kind === "haze") || (b.share ?? 0) - (a.share ?? 0));
  // A share of exactly nothing, as the engine answers it: never one that only rounds to 0%.
  const nothing = all.filter((light) => light.share === 0);
  const count = nothing.length;
  const which = nothingSaid(nothing, named);
  const engineSays = lights.filter((l) => drawingWords(l.why)).map((l) => `${named(l)}: ${l.why}`);
  return (
    <>
      {all.length > 0 && (
        <div className={own.row} data-row="light">
          <span className={own.label}>{tx("Light")}</span>
          <span className={own.lights}>
            {lights.map((light, i) => (
              <span className={own.light} key={i} data-light={light.kind ?? ""}>
                <span className={own.mono}>{named(light)}</span>
                <span className={own.mono}>{light.share === undefined ? "" : `${Math.round(light.share * 100)}%`}</span>
                <span className={own.quiet}>{drawingWords(light.why) ? plainKind(light.kind) : reason(light.why)}</span>
              </span>
            ))}
            {count > 0 && (
              <span className={`${own.quiet} ${own.nothing}`} data-lights-nothing>
                {count === 1
                  ? tx`1 light gives nothing here: ${which}`
                  : tx`${count} lights give nothing here: ${which}`}
              </span>
            )}
          </span>
        </div>
      )}
      {(!!drawn.unread?.length || engineSays.length > 0) && (
        <div className={own.row} data-row="unread">
          <span className={own.label} />
          {/* How the engine drew it, in its words, and what it left out of this count: for its reader. */}
          <details className={said.details}>
            <summary>
              <T>Details</T>
            </summary>
            <span className={said.sentence} data-part="engine-said">
              {engineSays.map((line) => (
                <span key={line} className={own.saidLine}>
                  {line}
                </span>
              ))}
              {!!drawn.unread?.length && (
                <span className={own.saidLine}>{tx`Not counted here: ${drawn.unread.join(", ")}`}</span>
              )}
            </span>
          </details>
        </div>
      )}
    </>
  );
}
