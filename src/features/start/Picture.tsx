/** A game's picture on the start screen, or its well; `waiting`: the engine is drawing it, and the well says so. */
import { useEffect, useRef, type ReactNode } from "react";
import { useTx } from "@/platform/i18n";

export function Picture({
  url,
  pixels,
  className,
  waiting,
  children,
}: {
  url: string | null;
  /** A playing game's picture as its pixels, drawn as they are in place of `url`. */
  pixels?: ImageData | null;
  className?: string;
  waiting?: boolean;
  /** What the empty well shows instead (a found game's first letter). */
  children?: ReactNode;
}) {
  const tx = useTx();
  if (pixels) return <Pixels pixels={pixels} className={className} />;
  return url ? (
    <img className={className} src={url} alt="" draggable={false} data-testid="start-picture" data-well />
  ) : waiting ? (
    <span className={className} aria-hidden data-well data-waiting="">
      {tx("Drawing…")}
    </span>
  ) : (
    <span className={className} aria-hidden data-well>
      {children}
    </span>
  );
}

function Pixels({ pixels, className }: { pixels: ImageData; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const on = canvas.current;
    if (!on) return;
    if (on.width !== pixels.width) on.width = pixels.width;
    if (on.height !== pixels.height) on.height = pixels.height;
    on.getContext("2d")?.putImageData(pixels, 0, 0);
  }, [pixels]);
  return <canvas ref={canvas} className={className} data-testid="start-picture" data-well />;
}
