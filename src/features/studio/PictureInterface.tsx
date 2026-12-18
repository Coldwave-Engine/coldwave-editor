/**
 * The game's interface over the picture (rest frame 7), a switch of the picture's eye: every
 * node's box outlined where the engine laid it out, dashed, the one with the focus in full and
 * named, the modal one named, and one line that says who has the focus. With the switch off,
 * a picked node's box alone is outlined. The boxes are the engine's (`ui.tree`: the middle and
 * the size in the frame's units, y up), placed on the player's frame: the whole picture, or
 * the camera's part of it while the picture shows more of the world.
 */
import type { RefObject } from "react";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import { usePlaced } from "./Rulers";
import { useStudio } from "./store";
import { boxOn, hasFocus, isModal, nodeName, useUi } from "./uiTree";
import { useCameraOnPicture } from "./view";
import styles from "./Eye.module.css";

/**
 * The game's interface on the picture, there only while there is one to show: its switch on, or
 * a picked thing among its nodes. Else it reads nothing of each picture's camera.
 */
export function PictureInterface(props: Parameters<typeof InterfaceOn>[0]) {
  const selection = useStudio((s) => s.selection);
  const there = useUi(
    (s) =>
      s.tree !== null &&
      s.frame !== null &&
      (s.shown || (selection !== null && s.tree.nodes.some((node) => node.entity === selection))),
  );
  return there ? <InterfaceOn {...props} /> : null;
}

function InterfaceOn({
  stage,
  pic,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
}) {
  const tx = useTx();
  const shown = useUi((s) => s.shown);
  const tree = useUi((s) => s.tree);
  const frame = useUi((s) => s.frame);
  const selection = useStudio((s) => s.selection);
  const placed = usePlaced(stage, pic);
  const camera = useCameraOnPicture();
  if (!tree || !frame || !placed) return null;
  const picked = selection ? (tree.nodes.find((node) => node.entity === selection) ?? null) : null;
  if (!shown && !picked) return null;
  const [w, h] = [placed.width, placed.height];
  // Where the player's frame lies on the picture, in its pixels.
  const on = camera
    ? {
        left: (camera.left / 100) * w,
        top: (camera.top / 100) * h,
        width: (camera.width / 100) * w,
        height: (camera.height / 100) * h,
      }
    : { left: 0, top: 0, width: w, height: h };
  // The switch outlines the nodes the game shows; a picked one is outlined though hidden.
  const nodes = shown ? tree.nodes.filter((node) => node.shown || node === picked) : picked ? [picked] : [];
  const focused = tree.nodes.find((node) => hasFocus(tree, node)) ?? null;
  const modal = tree.nodes.find((node) => isModal(tree, node)) ?? null;
  const modalName = modal ? nodeName(modal) : "";
  return (
    <>
      <svg
        className={styles.interface}
        style={{ left: placed.left, top: placed.top, width: w, height: h }}
        viewBox={`0 0 ${w} ${h}`}
        aria-hidden="true"
        data-testid="studio-interface-boxes"
      >
        {nodes.map((node) => {
          const box = boxOn(node, frame, on);
          return (
            <rect
              key={node.entity}
              x={box.x - 1.5}
              y={box.y - 1.5}
              width={box.w + 3}
              height={box.h + 3}
              data-node={nodeName(node)}
              data-focus={node === focused || undefined}
              data-picked={node === picked || undefined}
            />
          );
        })}
      </svg>
      {shown && focused && focused.shown && (
        <NameTag
          at={boxOn(focused, frame, on)}
          placed={placed}
          side="right"
          text={`${nodeName(focused)} · ${tx("focus")}`}
          testId="studio-interface-focus"
        />
      )}
      {shown && modal && modal.shown && (
        <NameTag
          at={boxOn(modal, frame, on)}
          placed={placed}
          side="top"
          text={`${modalName} · ${tx("modal")}`}
          testId="studio-interface-modal"
        />
      )}
      {shown && (
        <div className={`${kit.tag} ${styles.interfaceLine}`} data-testid="studio-interface-line" data-over-picture="">
          <b className={styles.interfaceWho}>
            {focused ? tx`Focus: ${nodeName(focused)}` : tx("Focus: no node has it")}
          </b>
          {modal && (
            <span className={styles.interfaceWhy}>{tx`${modalName} is modal: nothing behind it takes the focus`}</span>
          )}
        </div>
      )}
    </>
  );
}

/** A name beside a box: to its right at its middle, or over its top-left corner. */
function NameTag({
  at,
  placed,
  side,
  text,
  testId,
}: {
  at: { x: number; y: number; w: number; h: number };
  placed: { left: number; top: number };
  side: "right" | "top";
  text: string;
  testId: string;
}) {
  const left = placed.left + (side === "right" ? at.x + at.w + 8 : at.x - 2);
  const top = placed.top + (side === "right" ? at.y + at.h / 2 - 9 : at.y - 5 - 18);
  return (
    <div
      className={side === "right" ? kit.name : `${kit.name} ${kit.nameNear}`}
      style={{ left: Math.round(left), top: Math.round(top), zIndex: 1 }}
      data-testid={testId}
    >
      {text}
    </div>
  );
}
