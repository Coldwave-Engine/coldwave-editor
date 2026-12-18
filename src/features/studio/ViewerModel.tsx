import { Fragment, useEffect } from "react";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import type { Shown } from "./AssetViewer";
import { meshCount, useCooked } from "./assetsCooked";
import { useModelPicture } from "./modelPicture";
import { ModelPaint } from "./ModelPaint";
import look from "./Viewer.module.css";

/** A model pictured alone by the engine, with the parts its cook answers below. */
export function ViewerModel({ path, shown }: { path: string; shown: Shown }) {
  const tx = useTx();
  const cooked = useCooked(path);
  const picture = useModelPicture(path);
  const parts = cooked && cooked !== "refused" ? cooked.parts : null;
  const facts = parts
    ? `${meshCount(parts) === 1 ? tx("1 mesh") : tx`${meshCount(parts)} meshes`} · ${parts.length === 1 ? tx("1 part") : tx`${parts.length} parts`}`
    : null;
  useEffect(() => {
    shown.play(null);
    shown.say(facts);
  });
  return (
    <>
      <div className={look.room} data-room="model">
        {picture?.kind === "picture" ? (
          <img
            className={look.modelPicture}
            src={picture.url}
            width={picture.width}
            height={picture.height}
            alt={tx`The model ${path}`}
          />
        ) : picture?.kind === "missing" ? (
          <p className={look.say}>
            {tx("The engine does not draw a model alone, apart from the game, yet.")}
            <br />
            {tx("Its parts are below as the engine's cook answers them; its picture and its clips wait on the engine.")}
          </p>
        ) : picture?.kind === "error" ? (
          <p className={look.say} role="alert">
            {tx(picture.message)}
          </p>
        ) : (
          <p className={look.say} role="status">
            {tx("Drawing the model…")}
          </p>
        )}
      </div>
      {cooked === "refused" || (cooked && cooked.problem) ? (
        <p className={look.line} role="alert">
          <Icon name="warn" small />
          {cooked === "refused" ? tx("The engine does not say what this file holds.") : cooked.problem}
        </p>
      ) : (
        parts && (
          <div className={look.parts} role="table" aria-label={tx`The parts of ${path}`}>
            <div role="row">
              <span role="columnheader">{tx("Part")}</span>
              <span role="columnheader">{tx("Material")}</span>
              <span role="columnheader">{tx("Vertices")}</span>
              <span role="columnheader">{tx("Triangles")}</span>
              <span role="columnheader">{tx("Left out")}</span>
            </div>
            {parts.map((p) => (
              <Fragment key={p.part}>
                <div role="row">
                  <b role="cell">
                    {p.mesh} · {p.part}
                  </b>
                  <span role="cell">{p.material}</span>
                  <i role="cell">{p.vertices}</i>
                  <i role="cell">{p.triangles}</i>
                  <i role="cell">{p.left_out}</i>
                </div>
                {p.paint && (
                  <div role="row" className={look.modelPaint}>
                    <div role="cell" aria-colspan={5}>
                      <ModelPaint paint={p.paint} />
                    </div>
                  </div>
                )}
              </Fragment>
            ))}
          </div>
        )
      )}
    </>
  );
}
