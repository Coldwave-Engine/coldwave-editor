import type { JsonError } from "./jsonValue";

export interface JsonEditorApi {
  reformat(): void;
  focus(): void;
}

export interface JsonValueEditorProps {
  initial: string;
  /** Original stored text, kept separate from an editable draft during temporary read-only access. */
  readOnlyValue?: string;
  validate: boolean;
  emptyIsNull?: boolean;
  readOnly?: boolean;
  ariaLabel: string;
  onChange: (text: string, error: JsonError | null, pending: boolean) => void;
  onReady?: (api: JsonEditorApi | null) => void;
  onSubmit?: () => void;
  onOpenWindow?: () => void;
}
