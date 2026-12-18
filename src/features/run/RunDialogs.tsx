import { useState } from "react";
import { Checkbox, Dialog, Input } from "@/ui";
import { useRunDialog, type PendingSecret } from "./dialogs";
import styles from "./Run.module.css";

function close() {
  useRunDialog.setState({ pending: null });
}

function SecretDialog({ message, save: initialSave, resolve }: PendingSecret) {
  const [secret, setSecret] = useState("");
  const [save, setSave] = useState(initialSave);
  const done = (v: { secret: string; save: boolean } | null) => {
    useRunDialog.setState({ secret: null });
    resolve(v);
  };
  return (
    <Dialog
      open
      title="SSH Authentication"
      onClose={() => done(null)}
      width={420}
      footerStart={<Checkbox checked={save} onChange={setSave} label="Save" />}
      buttons={[
        { label: "Connect", role: "default", disabled: !secret, onClick: () => done({ secret, save }) },
        { label: "Cancel", role: "cancel" },
      ]}
    >
      <div className={styles.dialogBody}>
        <span>{message}</span>
        <Input
          autoFocus
          type="password"
          aria-label="Password or passphrase"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && secret) {
              e.preventDefault();
              done({ secret, save });
            }
          }}
        />
      </div>
    </Dialog>
  );
}

function PromptDialog({ title, resolve }: { title: string; resolve: (v: string | null) => void }) {
  const [value, setValue] = useState("");
  const done = (v: string | null) => {
    close();
    resolve(v);
  };
  return (
    <Dialog
      open
      title={title}
      onClose={() => done(null)}
      width={420}
      buttons={[
        { label: "OK", role: "default", onClick: () => done(value) },
        { label: "Cancel", role: "cancel" },
      ]}
    >
      <div className={styles.dialogBody}>
        <Input autoFocus aria-label="Value" value={value} onChange={(e) => setValue(e.target.value)} />
      </div>
    </Dialog>
  );
}

export function RunDialogsOverlay() {
  const pending = useRunDialog((s) => s.pending);
  const secret = useRunDialog((s) => s.secret);
  return (
    <>
      {pending && <PromptDialog title={pending.title} resolve={pending.resolve} />}
      {secret && <SecretDialog {...secret} />}
    </>
  );
}
