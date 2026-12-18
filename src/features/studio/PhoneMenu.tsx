/**
 * The device menu: the phones, iPhone simulators and Android emulators the engine and Xcode
 * list, the last one played on ticked, under where the game goes in the target's menu
 * (ShipBar.tsx), so the bar keeps the frame's controls where they stand. A row plays the game there.
 */
import type { useTx } from "@/platform/i18n";
import type { MenuItem } from "@/ui";
import kit from "@/ui/kit/Kit.module.css";
import { phoneKindWords, usePhone } from "./phone";

/** A phone, drawn as the kit draws its marks: a 16 box, a 1.4 stroke. */
export function PhoneMark() {
  return (
    <svg className={kit.i + " " + kit.small} viewBox="0 0 16 16" aria-hidden="true" data-icon="phone">
      <path d="M5.2 1.6h5.6c.7 0 1.2.5 1.2 1.2v10.4c0 .7-.5 1.2-1.2 1.2H5.2c-.7 0-1.2-.5-1.2-1.2V2.8c0-.7.5-1.2 1.2-1.2zM7 12.4h2" />
    </svg>
  );
}

/**
 * The menu's rows: a choice of device, as Desktop and Web are a choice above them (the last one
 * played on ticked), and why a system has none, said as a line, not offered as a command. The
 * phone's own controls (show it, stop it, look again) are in its view and the command search.
 */
export function phoneMenu(tx: ReturnType<typeof useTx>): MenuItem[] {
  const { phones, none, last, looking } = usePhone.getState();
  const rows: MenuItem[] = [{ kind: "header", label: tx("Play on a phone") }];
  if (looking && !phones.length) rows.push({ kind: "header", label: tx("Looking for phones…") });
  for (const phone of phones) {
    const state = phone.ready ? "" : ` · ${phone.real ? phone.state : tx("not running")}`;
    rows.push({
      kind: "action",
      action: "studio.phone.play",
      arg: phone.id,
      verbatim: true,
      label: `${phone.name} — ${phoneKindWords(phone)}${state}`,
      checked: phone.id === last,
      icon: null,
    });
  }
  for (const said of none) rows.push({ kind: "header", label: said });
  return rows;
}
