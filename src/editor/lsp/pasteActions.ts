import { registerAction } from "@/platform/actions";
import { useLspPopup } from "./popupStore";

export function registerImportsOnPasteActions(): () => void {
  return registerAction({
    id: "code.applyPastedImports",
    title: "Add Imports",
    category: "Code",
    hidden: true,
    run: ({ arg }) => {
      const popup = useLspPopup.getState().popup;
      if (popup?.kind === "importsOnPaste" && Array.isArray(arg))
        popup.onApply(arg.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < popup.imports.length));
    },
  });
}
