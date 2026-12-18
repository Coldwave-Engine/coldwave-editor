/**
 * The export view's "Not there yet": what an export from the editor does not do today, each in
 * words that are true of the engine as it is. Phones are exported by the engine from the command
 * line (`frost export ios`, `frost export android`); the editor has no button for them yet.
 * Consoles are planned, and a port waits on an agreement with each platform holder.
 */
import clsx from "clsx";
import { useTx } from "@/platform/i18n";
import { openExternalUrl } from "@/platform/openUrl";
import { T } from "@/ui";
import kit from "@/ui/kit/Kit.module.css";
import styles from "./ExportView.module.css";

/** The engine's guide to putting a game on a phone. */
export const PHONES_GUIDE = "https://coldwave.sh/guides/export";

function NotYet({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className={styles.notYet}>
      <b>{title}</b>
      {text}
      {children}
    </div>
  );
}

export function NotThereYet() {
  const tx = useTx();
  return (
    <>
      <div className={clsx(kit.head, styles.notYetHead)}>
        <span className={kit.title}>
          <T>Not there yet</T>
        </span>
      </div>
      <NotYet title={tx("No installer")} text={tx("The folder is the game. Zip it and send it.")} />
      <NotYet title={tx("Not signed")} text={tx("Another computer asks before it starts the game the first time.")} />
      <NotYet
        title={tx("Only this kind of computer")}
        text={tx("Players for the other two desktop systems are coming.")}
      />
      <NotYet
        title={tx("Phones from the command line")}
        text={tx("frost export ios and frost export android make the apps today. Buttons here are coming.")}
      >
        {" "}
        <button type="button" className={styles.link} onClick={() => void openExternalUrl(PHONES_GUIDE)}>
          {tx("The guide to phones")}
        </button>
      </NotYet>
      <NotYet
        title={tx("Consoles are planned")}
        text={tx("A port needs an agreement with each platform holder first.")}
      />
      <NotYet title={tx("No publishing")} text={tx("Nothing is uploaded. The web folder goes on any host of files.")} />
    </>
  );
}
