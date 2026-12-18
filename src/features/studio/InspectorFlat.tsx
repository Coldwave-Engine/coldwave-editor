/**
 * A flat game's picked thing in the docked Inspector, in the order and words of its frame:
 * the place whole (Position, Size, Turn, Scale, Pivot, Layer), then what draws it and its other
 * parts (Sprite, Animation, the game's own), then how it moves and collides as one Body, then
 * its script with the numbers it reads, then its tags.
 */
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { gamesOwn } from "./groups";
import { BODY_PARTS, BodyGroup, isTag, partWord, Tags } from "./InspectorGroups";
import { DockedPart } from "./InspectorPart";
import { FlatPlace, placeDrawer } from "./InspectorPlace";
import { PLACE_PARTS } from "./parts";
import { engineWords } from "./partWords";
import { ScriptPart } from "./ScriptPart";
import { useStudio } from "./store";
import { placed } from "./placeNames";

export function FlatParts({
  values,
  components,
  declaredParts,
}: {
  values: readonly EngineComponentValues[];
  components: readonly EngineComponent[];
  declaredParts: ReadonlySet<string> | null;
}) {
  useTx();
  const stepped = useStudio((s) => s.step > 0);
  const drawer = placeDrawer(values);
  const shown = values.filter((c) => c.component !== "Transform" && !PLACE_PARTS.includes(c.component));
  const tags = shown.filter(isTag).map((c) => c.component);
  const body = BODY_PARTS.flatMap((name) => shown.filter((c) => c.component === name && !isTag(c)));
  const rest = shown.filter((c) => !isTag(c) && !BODY_PARTS.includes(c.component));
  const part = (c: EngineComponentValues) => (
    <DockedPart
      key={c.component}
      values={c}
      schema={components.find((s) => s.name === c.component)}
      own={gamesOwn(c.component, declaredParts)}
      title={partWord(c.component)}
      without={drawer && c.component === drawer.part ? drawer.fields : []}
    />
  );
  // Folded, the Body says each of its parts' first two clauses: "dynamic · capsule 12 × 24 · walks slopes to 50°".
  const sum = body
    .flatMap((c) => {
      const of = (name: string) => c.fields.find((f) => f.name === name)?.value;
      return (engineWords(c.component, of, stepped) ?? []).slice(0, 2);
    })
    .join(" · ");
  return (
    <>
      <FlatPlace values={values} components={components} />
      {rest.map(part)}
      <BodyGroup parts={body.map((c) => c.component)} sum={sum}>
        {body.map(part)}
      </BodyGroup>
      <ScriptPart />
      <Tags tags={tags} />
    </>
  );
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ FlatParts });
