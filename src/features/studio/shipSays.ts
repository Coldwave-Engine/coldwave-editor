/**
 * The game did not open away from the picture, or was not exported: said calmly, once, in the
 * dock's line (and in the export's own place, ExportView), never as a red balloon that stays
 * over the composer.
 */
import { happened } from "./saying";
import { useShip } from "./ship";

export function installShipSays(): () => void {
  return useShip.subscribe((s, was) => {
    if (!s.refused || s.refused === was.refused) return;
    const { title, said } = s.refused;
    happened({ key: `ship:${title}`, what: `${title}: ${said}` });
  });
}
