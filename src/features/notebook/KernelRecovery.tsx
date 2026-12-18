import { useId, useState } from "react";
import type { Sdk } from "@/bindings";
import { tx } from "@/platform/i18n";
import { Button, Dialog, IconButton, Input, Select } from "@/ui";
import styles from "./Notebook.module.css";

export function kernelStartupProblem(error: string): "missingKernel" | "startup" | null {
  if (!/(?:;\s*selected Python:|^cannot start selected Python\b|^selected Python kernel\b)/i.test(error)) return null;
  return /\bNo module named ['"]?ipykernel(?:_launcher)?['"]?(?=[\s;]|$)/i.test(error) ? "missingKernel" : "startup";
}

export function KernelErrorMessage({
  error,
  disabled,
  onChoose,
}: {
  error: string;
  disabled: boolean;
  onChoose(): void;
}) {
  const problem = kernelStartupProblem(error);
  if (!problem) return <>{error}</>;
  return (
    <>
      {problem === "missingKernel"
        ? tx("Python could not start because ipykernel is missing.")
        : tx("Python could not start.")}
      <span className={styles.kernelHelp}>
        {problem === "missingKernel"
          ? tx("Choose a Python environment with ipykernel, then run the cell again.")
          : tx("Check the error details or choose another Python environment, then run the cell again.")}
      </span>
      <Button size="small" disabled={disabled} onClick={onChoose}>
        Choose Python interpreter…
      </Button>
      <details>
        <summary>{tx("Kernel error details")}</summary>
        <pre>{error}</pre>
      </details>
    </>
  );
}

export function NotebookInterpreter({
  python,
  environments,
  disabled,
  onSelect,
  onChoose,
  onRefresh,
}: {
  python: string | null;
  environments: readonly Sdk[];
  disabled: boolean;
  onSelect(path: string): void;
  onChoose(): void;
  onRefresh(): void;
}) {
  const options = environments.map((sdk) => ({
    value: sdk.path,
    verbatim: true,
    verbatimDetail: true,
    label: sdk.name,
    detail: sdk.path,
  }));
  if (python && !options.some((option) => option.value === python))
    options.unshift({ value: python, label: python, verbatim: true, detail: python, verbatimDetail: true });
  return (
    <>
      <Select
        className={styles.interpreter}
        aria-label={tx("Notebook Python interpreter")}
        placeholder="Select Python interpreter"
        value={python}
        options={options}
        disabled={disabled}
        onChange={onSelect}
      />
      <IconButton icon="folder-open" title="Choose Python interpreter…" disabled={disabled} onClick={onChoose} />
      <IconButton icon="refresh" title="Refresh Python interpreters" disabled={disabled} onClick={onRefresh} />
    </>
  );
}

export function PythonPathDialog({
  python,
  disabled,
  onSelect,
  onClose,
}: {
  python: string | null;
  disabled: boolean;
  onSelect(path: string): void;
  onClose(): void;
}) {
  const [path, setPath] = useState(python ?? "");
  const id = useId();
  const help = useId();
  const valid =
    !!path.trim() && [...path].every((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127);
  return (
    <Dialog
      open
      title={tx("Choose Python interpreter…")}
      onClose={onClose}
      buttons={[
        { label: "Cancel", role: "cancel" },
        {
          label: "Use interpreter",
          role: "default",
          disabled: disabled || !valid,
          onClick: () => {
            if (disabled || !valid) return;
            onSelect(path.trim());
            onClose();
          },
        },
      ]}
    >
      <div className={styles.pythonPath}>
        <label htmlFor={id}>{tx("Python executable path")}</label>
        <Input
          id={id}
          aria-describedby={help}
          value={path}
          onChange={(event) => setPath(event.target.value)}
          disabled={disabled}
          autoSelect
          mono
        />
        <p id={help} className={styles.notice}>
          {tx(
            "Enter the Python executable path on the notebook host. Relative paths start at the project root. No code runs or packages are installed when you select it.",
          )}
        </p>
      </div>
    </Dialog>
  );
}
