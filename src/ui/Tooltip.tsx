/**
 * Tooltips are attribute-driven: any element with `data-tooltip` (and optional
 * `data-tooltip-shortcut`) gets one, shown by the single `<TooltipHost/>` after
 * 600ms of hover. Hidden on scroll, key press, pointer down or leave.
 *
 * Text cut off with an ellipsis gets one too, showing it whole, while it is cut off and
 * has no tooltip or `title` of its own.
 */
import { useEffect, useId, useRef, useState } from "react";
import clsx from "clsx";
import { createPortal } from "react-dom";
import { computePosition, flip, offset, shift } from "@floating-ui/react-dom";
import styles from "./Tooltip.module.css";
import { tx } from "@/platform/i18n";
import { pngDataUrl } from "@/platform/pngDataUrl";

export const TOOLTIP_DELAY = 600;
const WARM_MS = 400;

export interface TooltipDetails {
  title: string;
  badge?: string;
  description?: string;
  image?: string;
  previewImage?: string;
  previewLabel?: string;
}

/** `verbatim`: `text` is shown as written (already translated, or a plugin's own text). */
export function tooltipAttrs(
  value: string | TooltipDetails | undefined,
  shortcut?: string,
  verbatim?: boolean,
): Record<string, string> {
  const text = typeof value === "object" ? value.title : value;
  if (!text) return {};
  const attrs: Record<string, string> = { "data-tooltip": text };
  if (typeof value === "object") {
    if (value.badge) attrs["data-tooltip-badge"] = value.badge;
    if (value.description) attrs["data-tooltip-description"] = value.description;
    const image = pngDataUrl(value.image);
    if (image) attrs["data-tooltip-image"] = image;
    const preview = previewImage(value.previewImage);
    if (preview && value.previewLabel) {
      attrs["data-tooltip-preview"] = preview;
      attrs["data-tooltip-preview-label"] = value.previewLabel;
    }
  }
  if (shortcut) attrs["data-tooltip-shortcut"] = shortcut;
  if (verbatim) attrs["data-tooltip-verbatim"] = "";
  return attrs;
}

function previewImage(value: unknown): string | undefined {
  const image = pngDataUrl(value);
  if (!image) return;
  const bytes = Uint8Array.from(atob(image.slice(22, 54)), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const width = view.getUint32(16),
    height = view.getUint32(20);
  return width > 0 && width <= 320 && height > 0 && height <= 180 ? image : undefined;
}

/** How far up from the hovered node an ellipsised text is looked for. */
const TRUNCATED_DEPTH = 4;

/** The element whose text is cut off with an ellipsis around `node`, up to `stop`, if any. */
function truncatedText(node: Element | null, stop: Element | null): HTMLElement | null {
  for (let el = node, depth = 0; el instanceof HTMLElement && depth < TRUNCATED_DEPTH; el = el.parentElement, depth++) {
    // A native tooltip shows instead, or the element opts out of auto-ellipsis tooltips.
    if (el.hasAttribute("title") || el.hasAttribute("data-no-tooltip")) return null;
    if (isTruncated(el)) return el;
    if (el === stop) break;
  }
  return null;
}

const isTruncated = (el: HTMLElement) =>
  el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis" && !!el.textContent?.trim();

/**
 * What the tooltip of `el` shows: its own text, and the whole of `cut`'s text while that is
 * cut off (with its own text beside it, when that says something else).
 */
function tooltipText(el: HTMLElement, cut: HTMLElement | null): { text: string; note?: string } | undefined {
  const own = el.dataset.tooltipVerbatim === undefined ? tx(el.dataset.tooltip) : el.dataset.tooltip;
  const whole = cut?.isConnected && isTruncated(cut) ? cut.textContent!.trim().replace(/\s+/g, " ") : undefined;
  if (!whole) return own ? { text: own, note: el.dataset.tooltipShortcut } : undefined;
  return { text: whole, note: own && !own.includes(whole) ? own : undefined };
}

interface Shown {
  text: string;
  badge?: string;
  description?: string;
  image?: string;
  shortcut?: string;
  previewImage?: string;
  previewLabel?: string;
  x: number;
  y: number;
  placed: boolean;
  stripe?: "left" | "right";
}

export function TooltipHost() {
  const [shown, setShown] = useState<Shown | null>(null);
  const tooltipId = useId();
  const tipRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastHidden = 0;
    let visible = false;
    let described: HTMLElement | null = null;
    let shownCut: HTMLElement | null = null;
    const detachDescription = () => {
      if (!described) return;
      const ids = (described.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter((id) => id && id !== tooltipId);
      if (ids.length) described.setAttribute("aria-describedby", ids.join(" "));
      else described.removeAttribute("aria-describedby");
      described = null;
    };
    const observer = new MutationObserver((records) => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      if (!anchor.isConnected) hide();
      else if (visible && records.some((record) => record.type === "attributes" && record.target === anchor))
        show(anchor, shownCut);
    });

    const hide = () => {
      clearTimeout(timer);
      observer.disconnect();
      detachDescription();
      if (visible) lastHidden = performance.now();
      visible = false;
      anchorRef.current = null;
      shownCut = null;
      setShown(null);
    };

    const show = (el: HTMLElement, cut: HTMLElement | null = null) => {
      const shows = el.isConnected ? tooltipText(el, cut) : undefined;
      if (!shows) {
        hide();
        return;
      }
      detachDescription();
      described = el;
      el.setAttribute("aria-describedby", [el.getAttribute("aria-describedby"), tooltipId].filter(Boolean).join(" "));
      observer.observe(document.body, { childList: true, subtree: true });
      observer.observe(el, {
        attributes: true,
        attributeFilter: [
          "data-tooltip",
          "data-tooltip-badge",
          "data-tooltip-description",
          "data-tooltip-image",
          "data-tooltip-preview",
          "data-tooltip-preview-label",
        ],
      });
      visible = true;
      shownCut = cut;
      anchorRef.current = el;
      const stripe = el.dataset.tooltipStripe;
      setShown({
        text: shows.text,
        shortcut: shows.note,
        badge: el.dataset.tooltipBadge,
        description: el.dataset.tooltipDescription,
        image: pngDataUrl(el.dataset.tooltipImage),
        previewImage: previewImage(el.dataset.tooltipPreview),
        previewLabel: el.dataset.tooltipPreviewLabel,
        x: -9999,
        y: -9999,
        placed: false,
        stripe: stripe === "left" || stripe === "right" ? stripe : undefined,
      });
    };

    const onOver = (e: PointerEvent) => {
      const target = e.target as Element | null;
      const owner = target?.closest?.<HTMLElement>("[data-tooltip]") ?? null;
      // Cut-off text inside an element with a tooltip shows in that tooltip.
      const cut = truncatedText(target, owner);
      const el = owner ?? cut;
      if (!el) return;
      if (el === anchorRef.current) return;
      clearTimeout(timer);
      if (visible) {
        show(el, cut);
        return;
      }
      const warm = performance.now() - lastHidden < WARM_MS;
      timer = setTimeout(() => show(el, cut), warm ? 0 : TOOLTIP_DELAY);
      anchorRef.current = el;
    };

    const onOut = (e: PointerEvent) => {
      const el = anchorRef.current;
      if (!el) return;
      const to = e.relatedTarget as Node | null;
      if (to && el.contains(to)) return;
      hide();
    };

    const onFocus = (event: FocusEvent) => {
      const el = (event.target as Element | null)?.closest?.<HTMLElement>("[data-tooltip-focus][data-tooltip]");
      if (!el) return;
      hide();
      anchorRef.current = el;
      timer = setTimeout(() => show(el), TOOLTIP_DELAY);
    };
    const onBlur = (event: FocusEvent) => {
      if (anchorRef.current?.contains(event.target as Node)) hide();
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onBlur);
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("keydown", hide, true);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("wheel", hide, { capture: true, passive: true });
    window.addEventListener("blur", hide);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      detachDescription();
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onBlur);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("keydown", hide, true);
      document.removeEventListener("scroll", hide, true);
      document.removeEventListener("wheel", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, [tooltipId]);

  useEffect(() => {
    if (!shown || shown.placed) return;
    const anchor = anchorRef.current;
    const tip = tipRef.current;
    if (!anchor || !tip) return;
    let cancelled = false;
    void computePosition(anchor, tip, {
      placement: shown.stripe === "right" ? "left" : shown.stripe === "left" ? "right" : "bottom",
      strategy: "fixed",
      middleware: [
        offset(6),
        flip({ padding: 6, ...(shown.stripe && { fallbackAxisSideDirection: "end" }) }),
        shift({ padding: 6 }),
      ],
    }).then(({ x, y }) => {
      if (!cancelled) setShown((s) => (s ? { ...s, x, y, placed: true } : s));
    });
    return () => {
      cancelled = true;
    };
  }, [shown]);

  if (!shown) return null;
  return createPortal(
    <div
      ref={tipRef}
      id={tooltipId}
      role="tooltip"
      className={clsx(
        styles.tooltip,
        shown.stripe && styles.stripe,
        (shown.badge || shown.description || shown.image || shown.previewImage) && styles.rich,
        shown.previewImage && styles.preview,
      )}
      data-placed={shown.placed || undefined}
      style={{ left: shown.x, top: shown.y }}
    >
      {shown.image && (
        <img
          className={styles.avatar}
          src={shown.image}
          alt=""
          width={32}
          height={32}
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
      )}
      {shown.badge || shown.description || shown.image || shown.previewImage ? (
        <div className={styles.details}>
          <div className={styles.heading}>
            <span className={styles.title}>{shown.text}</span>
            {shown.badge && <span className={styles.badge}>{shown.badge}</span>}
          </div>
          {shown.description && <span className={styles.description}>{shown.description}</span>}
          {shown.previewImage && shown.previewLabel && (
            <figure className={styles.capture}>
              <img
                src={shown.previewImage}
                alt=""
                onError={(event) => {
                  event.currentTarget.hidden = true;
                }}
              />
              <figcaption>{shown.previewLabel}</figcaption>
            </figure>
          )}
        </div>
      ) : (
        <span className={styles.text}>{shown.text}</span>
      )}
      {shown.shortcut && <span className={styles.shortcut}>{shown.shortcut}</span>}
    </div>,
    document.body,
  );
}
