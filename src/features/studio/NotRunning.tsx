/** What the Inspector says while no game runs. */
import { T } from "@/ui";
import styles from "./Studio.module.css";

export function NotRunning() {
  return (
    <div className={styles.panel}>
      <p className={styles.quiet}>
        <T>The game is not running.</T>
      </p>
    </div>
  );
}
