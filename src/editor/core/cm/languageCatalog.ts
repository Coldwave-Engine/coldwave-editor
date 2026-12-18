import type { DocBackend, LanguageInfo } from "../backend";

let infos: Map<string, LanguageInfo> | null = null;
let infosPromise: Promise<Map<string, LanguageInfo>> | null = null;
let infosBackend: DocBackend | null = null;

export function loadLanguageInfos(backend: DocBackend): Promise<Map<string, LanguageInfo>> {
  infosBackend = backend;
  return (infosPromise ??= backend
    .languages()
    .then((list) => (infos = new Map(list.map((l) => [l.id, l]))))
    .catch((e) => {
      console.warn("languages() failed", e);
      infosPromise = null;
      return (infos = new Map());
    }));
}

export function languageInfo(id: string): LanguageInfo | undefined {
  return infos?.get(id);
}

/**
 * The language list changed (a plugin added or removed languages): fetch it
 * again. Open documents follow through their `docLanguage` events.
 */
export function refreshLanguageInfos(): Promise<unknown> {
  infosPromise = null;
  return infosBackend ? loadLanguageInfos(infosBackend) : Promise.resolve();
}

/** Test hook. */
export function _resetLanguages() {
  infos = null;
  infosPromise = null;
}

/**
 * `uiMode` of the backend language for a file name (longest extension first,
 * like the backend's detection); `undefined` when the languages are not loaded
 * or none matches.
 */
export function uiModeForPath(path: string): string | null | undefined {
  if (!infos) return undefined;
  let rest = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  for (let dot = rest.indexOf("."); dot >= 0; dot = rest.indexOf(".")) {
    rest = rest.slice(dot + 1);
    for (const info of infos.values()) if (info.extensions.includes(rest)) return info.uiMode;
  }
  return undefined;
}

export function hasLanguageInfos(): boolean {
  return infos !== null;
}

export const languageInfos = (): Map<string, LanguageInfo> | null => infos;
export const languageBackend = (): DocBackend | null => infosBackend;
