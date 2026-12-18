/** A model override's reset lives in its row's overflow. */
import { useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Menu } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
export function MaterialReset({ field, title }: { field: string; title: string }) {
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={kit.ib}
        aria-label={tx`More for ${title}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="more" />
      </button>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        items={[
          {
            label: field === "roughness" ? tx("Use model roughness") : tx("Use model metal"),
            verbatim: true,
            run: () =>
              void executeAction("studio.setField", { component: "Mesh", field, value: { kind: "number", value: -1 } }),
          },
        ]}
      />
    </>
  );
}
