/** Under the landing's stage when the engine did not play the game or stopped it: plain words, its own under Details. */
import { useTx } from "@/platform/i18n";
import { Said } from "@/ui/kit/Said";
import kit from "@/ui/kit/Kit.module.css";

export function StageSays({ said }: { said: string | null | undefined }) {
  const tx = useTx();
  return (
    <span role="status" className={kit.q} data-testid="start-not-playing">
      <Said plain={tx("It is not playing: the engine did not run it here.")} said={said} />
    </span>
  );
}
