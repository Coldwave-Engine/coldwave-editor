/** The Assets dock's switch: the game's files, Make, or where each came from (Sources). */
import { useTx } from "@/platform/i18n";
import { showAssets, useAssetsMode, type AssetsMode } from "./assetsMode";
import styles from "./Sources.module.css";

export function AssetsModes() {
  const tx = useTx();
  const mode = useAssetsMode((s) => s.mode);
  const modes: [AssetsMode, string][] = [
    ["files", tx("Files")],
    ["make", tx("Make")],
    ["sources", tx("Sources")],
  ];
  return (
    <span className={styles.seg} role="group" aria-label={tx("What Assets shows")}>
      {modes.map(([key, words]) => (
        <button key={key} type="button" aria-pressed={mode === key} onClick={() => showAssets(key)}>
          {words}
        </button>
      ))}
    </span>
  );
}
