/** The model's own material, read-only under the part that owns it. */
import { useTx } from "@/platform/i18n";
import type { ReactNode } from "react";
import { Icon } from "@/ui/kit/Icon";
import type { Paint } from "./assetsCooked";
import own from "./ModelPaint.module.css";

export function ModelPaint({ paint }: { paint?: Paint | null }) {
  const tx = useTx();
  if (!paint) return null;
  const number = (n: number) => String(Number(n.toFixed(4)));
  const vector = (values: number[]) => values.map(number).join(", ");
  const row = (label: string, value: ReactNode) => (
    <div className={own.row} key={label}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  // The Inspector's own words for the same choice (MeshMaterial's Blend row).
  const blends: Record<string, string> = { opaque: tx("opaque"), blend: tx("alpha"), mask: tx("cut-out") };
  const cover = blends[paint.alpha_mode] ?? paint.alpha_mode;
  const rough = number(paint.roughness),
    metal = number(paint.metallic);
  const pictureName = (value: string | null | undefined) => {
    const index = value?.slice(1);
    return value?.startsWith("#") ? tx`embedded image ${index}` : value;
  };
  const pictures = [
    [tx("Colour"), paint.base_color_texture],
    [tx("Metal / rough"), paint.metallic_roughness_texture],
    [tx("Normal"), paint.normal_texture],
    [tx("Occlusion"), paint.occlusion_texture],
    [tx("Glow"), paint.emissive_texture],
  ].filter((entry) => entry[1] !== null);
  return (
    <details className={own.paint} data-model-paint="">
      <summary>
        <Icon name="cr" />
        {tx`${cover} · rough ${rough} · metal ${metal}`}
      </summary>
      <dl aria-label={tx("From model")}>
        {row(
          tx("Base colour"),
          <>
            <span
              className={own.swatch}
              aria-hidden="true"
              style={{
                backgroundColor: `rgba(${paint.base_color
                  .slice(0, 3)
                  .map((v) => v * 255)
                  .join(",")},${paint.base_color[3]})`,
              }}
            />
            {`#${paint.base_color
              .slice(0, 3)
              .map((v) =>
                Math.round(Math.min(1, Math.max(0, v)) * 255)
                  .toString(16)
                  .padStart(2, "0"),
              )
              .join("")}`}
          </>,
        )}
        {paint.base_color[3] !== undefined && row(tx("Opacity"), number(paint.base_color[3]))}
        {row(tx("Metal"), number(paint.metallic))}
        {row(tx("Rough"), number(paint.roughness))}
        {row(tx("Glow"), vector(paint.emissive))}
        {row(tx("Blend"), cover)}
        {paint.alpha_mode === "mask" && row(tx("Cut-out at"), number(paint.alpha_cutoff))}
        {row(tx("Double-sided"), paint.double_sided ? tx("Yes") : tx("No"))}
        {pictures.length
          ? pictures.map(([label, value]) => row(label!, pictureName(value)))
          : row(tx("Pictures"), tx("None"))}
        {pictures.length > 0 && (
          <>
            {row(tx("Offset"), vector(paint.uv.offset))}
            {row(tx("Turn"), `${number(paint.uv.rotation)} rad`)}
            {row(tx("Scale"), vector(paint.uv.scale))}
          </>
        )}
        {paint.normal_texture !== null && row(tx("Normal scale"), number(paint.normal_scale))}
        {paint.occlusion_texture !== null && row(tx("Occlusion"), number(paint.occlusion_strength))}
      </dl>
    </details>
  );
}
