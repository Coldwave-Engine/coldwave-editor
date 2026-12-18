/**
 * The assets browser's left column: the game's folder and its folders, which fold under it,
 * then the kinds of its files, then what nothing uses, each with how many files; a press
 * shows that place's files.
 */
import { useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon, type IconName } from "./Icon";
import { KINDS, type FileKind } from "./gameFiles";
import { useLibrary, type Place } from "./library";
import { projectFolder } from "./model";
import { useStudio } from "./store";
import look from "./Assets.module.css";

/** Each kind's mark. */
export const KIND_ICON: Record<FileKind, IconName> = {
  sheet: "image",
  picture: "image",
  tileset: "tiles",
  sound: "sound",
  font: "text",
  atlas: "image",
  model: "thing",
  scene: "scene",
  script: "script",
  // Never shown here (assetKind): the project file, a library as a script, a test.
  project: "folder",
  library: "script",
  test: "script",
  run: "play",
};

const placeKey = (place: Place) =>
  "folder" in place ? `folder:${place.folder}` : "kind" in place ? `kind:${place.kind}` : "unused";

export /** The folders, then the kinds, then what nothing uses: each with how many files. */
function Places({ folders }: { folders: Map<string, number> }) {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const place = useLibrary((s) => s.place);
  const files = useLibrary((s) => s.files);
  const kinds = useLibrary((s) => s.kinds);
  const uses = useLibrary((s) => s.uses);
  const game = project ? projectFolder(project).replace(/^.*[\\/]/, "") : "";
  const at = placeKey(place);
  // The game's folder folds its folders away, as the frame's tree does.
  const [shut, setShut] = useState(false);
  const row = (key: string, to: Place, icon: IconName, name: string, count: number, depth: number, fold?: boolean) => (
    <button
      key={key}
      type="button"
      role="treeitem"
      aria-selected={at === key}
      aria-expanded={fold === undefined ? undefined : !fold}
      className={look.placeRow}
      style={{ paddingLeft: 8 + depth * 14 }}
      onClick={() => void executeAction("studio.assets.place", to)}
    >
      {fold === undefined ? (
        <span className={look.placeFold} />
      ) : (
        <span
          className={look.placeFold}
          onClick={(e) => {
            e.stopPropagation();
            setShut(!fold);
          }}
        >
          <Icon name={fold ? "cr" : "cd"} small />
        </span>
      )}
      <Icon name={icon} small className={look.placeIcon} />
      <span className={look.placeName}>{name}</span>
      <span className={look.placeCount}>{count}</span>
    </button>
  );
  const unused = (files ?? []).filter(
    (f) =>
      f.path && !uses[f.path]?.length && /\.(png|jpe?g|gif|webp|bmp|ogg|wav|mp3|flac|ttf|otf|woff2?)$/i.test(f.path),
  ).length;
  return (
    <div className={look.places} role="tree" aria-label={tx("Folders and kinds")}>
      {[...folders]
        .filter(([folder]) => !shut || !folder)
        .map(([folder, count]) =>
          row(
            `folder:${folder}`,
            { folder },
            "folder",
            folder ? folder.replace(/^.*\//, "") : game,
            count,
            folder ? folder.split("/").length : 0,
            folder || folders.size < 2 ? undefined : shut,
          ),
        )}
      <span className={look.gap} />
      {KINDS.filter(
        // An atlas and a model are listed as kinds only when the game has one: most games have neither.
        ([kind]) => (kind !== "atlas" && kind !== "model" && kind !== "run") || Object.values(kinds).includes(kind),
      ).map(([kind, plural]) =>
        row(
          `kind:${kind}`,
          { kind },
          KIND_ICON[kind],
          tx(plural),
          Object.values(kinds).filter((k) => k === kind).length,
          0,
        ),
      )}
      <span className={look.gap} />
      {row("unused", { unused: true }, "eyeoff", tx("Not used"), unused, 0)}
    </div>
  );
}
