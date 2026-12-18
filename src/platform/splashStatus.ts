/**
 * The words under the launch splash's progress line: the step that is really running,
 * and the app's version once the backend has told it. Nothing here keeps the splash up;
 * when it has left, these do nothing.
 */
import { tx } from "./i18n";
import { usePlatform } from "./platformInfo";
import { useProject } from "./project";

function part(name: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`#splash .${name}`);
}

/** Names the step in progress on the splash; `null` clears it. */
export function setSplashStatus(text: string | null): void {
  const el = part("splash-status");
  if (el) el.textContent = text ?? "";
}

/** Follows the steps the platform itself knows: a project being opened, and the version. */
export function watchSplashStatus(): () => void {
  const project = (opening: boolean) => setSplashStatus(opening ? tx("Opening the project") : null);
  const version = (value: string | null) => {
    const el = part("splash-version");
    if (el && value) el.textContent = value;
  };
  if (useProject.getState().opening) project(true);
  version(usePlatform.getState().version);
  const offProject = useProject.subscribe((s, prev) => {
    if (s.opening !== prev.opening) project(s.opening);
  });
  const offVersion = usePlatform.subscribe((s, prev) => {
    if (s.version !== prev.version) version(s.version);
  });
  return () => {
    offProject();
    offVersion();
  };
}
