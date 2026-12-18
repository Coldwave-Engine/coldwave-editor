import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TOOLTIP_DELAY, TooltipHost, tooltipAttrs } from "./Tooltip";
import styles from "./Tooltip.module.css";

describe("tooltipAttrs", () => {
  it("returns empty object when text is missing", () => {
    expect(tooltipAttrs(undefined)).toEqual({});
    expect(tooltipAttrs("")).toEqual({});
  });

  it("sets data-tooltip and optional shortcut", () => {
    expect(tooltipAttrs("Close Tab")).toEqual({ "data-tooltip": "Close Tab" });
    expect(tooltipAttrs("Save All", "Ctrl+S")).toEqual({
      "data-tooltip": "Save All",
      "data-tooltip-shortcut": "Ctrl+S",
    });
  });
});

describe("TooltipHost", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("shows tooltip text with styles.text class and shortcut after delay", async () => {
    render(
      <div>
        <TooltipHost />
        <button type="button" {...tooltipAttrs("d:/project/src/main.rs", "Ctrl+Shift+S")}>
          Tab
        </button>
      </div>,
    );

    const button = screen.getByRole("button", { name: "Tab" });
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.pointerOver(button);
    expect(screen.queryByRole("tooltip")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(TOOLTIP_DELAY);
    });

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toBeInTheDocument();
    expect(tooltip).toHaveClass(styles.tooltip!);

    const textSpan = tooltip.querySelector(`.${styles.text!}`);
    expect(textSpan).toBeInTheDocument();
    expect(textSpan?.textContent).toBe("d:/project/src/main.rs");

    const shortcutSpan = tooltip.querySelector(`.${styles.shortcut!}`);
    expect(shortcutSpan).toBeInTheDocument();
    expect(shortcutSpan?.textContent).toBe("Ctrl+Shift+S");

    // Pointer out hides the tooltip
    fireEvent.pointerOut(button);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it.each(["left", "right", undefined, "invalid"])("keeps dismissal behavior for %s tooltips", (stripe) => {
    render(
      <>
        <TooltipHost />
        <button type="button" data-tooltip-stripe={stripe} {...tooltipAttrs("Project", "⌘1", true)}>
          Project
        </button>
      </>,
    );
    const button = screen.getByRole("button");
    for (const dismiss of [
      () => fireEvent.pointerOut(button),
      () => fireEvent.pointerDown(button),
      () => fireEvent.keyDown(button, { key: "Escape" }),
      () => fireEvent.scroll(document),
      () => fireEvent.wheel(document),
      () => fireEvent.blur(window),
    ]) {
      fireEvent.pointerOver(button);
      act(() => vi.advanceTimersByTime(TOOLTIP_DELAY));
      const tooltip = screen.getByRole("tooltip");
      expect(tooltip.classList.contains(styles.stripe!)).toBe(stripe === "left" || stripe === "right");
      dismiss();
      expect(screen.queryByRole("tooltip")).toBeNull();
    }
  });
});

describe("rich cached tooltips", () => {
  const image =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  it("shows a compact title, muted badge, actual context and inline avatar after the normal delay", () => {
    render(
      <>
        <TooltipHost />
        <button
          {...tooltipAttrs(
            { title: "HAL", badge: "Virtual member", description: "Product Ads · Backend reviewer", image },
            undefined,
            true,
          )}
        >
          HAL
        </button>
      </>,
    );
    fireEvent.pointerOver(screen.getByRole("button"));
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY));
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveClass(styles.rich!);
    expect(tip).toHaveTextContent("HAL");
    expect(tip).toHaveTextContent("Virtual member");
    expect(tip).toHaveTextContent("Product Ads · Backend reviewer");
    expect(tip.querySelector("img")).toHaveAttribute("src", image);
    expect(tip.querySelector("img")).toHaveAttribute("alt", "");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
  it("rejects remote and active image sources even when directly placed on the anchor", () => {
    expect(tooltipAttrs({ title: "HAL", image: "https://example.test/avatar.png" })).not.toHaveProperty(
      "data-tooltip-image",
    );
    render(
      <>
        <TooltipHost />
        <button data-tooltip="HAL" data-tooltip-badge="Virtual member" data-tooltip-image="data:image/svg+xml,<svg/>">
          HAL
        </button>
      </>,
    );
    fireEvent.pointerOver(screen.getByRole("button"));
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY));
    expect(screen.getByRole("tooltip").querySelector("img")).toBeNull();
  });
});

describe("cached tab previews", () => {
  const image =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  it("describes keyboard focus without activating, and removes only its own description on Escape/blur/unmount", () => {
    const click = vi.fn();
    const { unmount } = render(
      <>
        <TooltipHost />
        <span id="existing">Existing help</span>
        <button
          aria-describedby="existing"
          data-tooltip-focus=""
          {...tooltipAttrs({ title: "Inactive", description: "Cached path" })}
          onClick={click}
        >
          Inactive tab
        </button>
      </>,
    );
    const button = screen.getByRole("button");
    fireEvent.focusIn(button);
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY));
    const tooltip = screen.getByRole("tooltip");
    expect(button.getAttribute("aria-describedby")?.split(" ")).toEqual(["existing", tooltip.id]);
    expect(click).not.toHaveBeenCalled();
    fireEvent.keyDown(button, { key: "Escape" });
    expect(button).toHaveAttribute("aria-describedby", "existing");
    expect(screen.queryByRole("tooltip")).toBeNull();
    for (const dismiss of [() => fireEvent.focusOut(button), unmount]) {
      fireEvent.focusIn(button);
      act(() => vi.advanceTimersByTime(TOOLTIP_DELAY));
      expect(screen.getByRole("tooltip")).toBeInTheDocument();
      dismiss();
      expect(button).toHaveAttribute("aria-describedby", "existing");
    }
  });
  it("keeps inline avatars separate from bounded captured-page images", () => {
    render(
      <>
        <TooltipHost />
        <button {...tooltipAttrs({ title: "Page", image, previewImage: image, previewLabel: "Last captured preview" })}>
          Tab
        </button>
      </>,
    );
    fireEvent.pointerOver(screen.getByRole("button"));
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY));
    const tip = screen.getByRole("tooltip");
    expect(tip.querySelector("img." + styles.avatar)).toHaveAttribute("width", "32");
    expect(tip.querySelector("figure img")).toHaveAttribute("src", image);
    expect(tip.querySelector("figcaption")).toHaveTextContent("Last captured preview");
  });
  it("updates a visible preview when cached attributes invalidate and dismisses removed anchors", async () => {
    const view = (captured: boolean) => (
      <>
        <TooltipHost />
        <button
          {...tooltipAttrs({
            title: "Page",
            previewImage: captured ? image : undefined,
            previewLabel: "Last captured preview",
          })}
        >
          Tab
        </button>
      </>
    );
    const { rerender } = render(view(true));
    fireEvent.pointerOver(screen.getByRole("button"));
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY));
    expect(screen.getByRole("tooltip").querySelector("figure")).not.toBeNull();
    await act(async () => {
      rerender(view(false));
      await Promise.resolve();
    });
    expect(screen.getByRole("tooltip").querySelector("figure")).toBeNull();
    await act(async () => {
      rerender(<TooltipHost />);
      await Promise.resolve();
    });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
  it("rejects remote, active, oversized and unlabelled previews", () => {
    const bytes = Uint8Array.from(atob(image.slice(22)), (c) => c.charCodeAt(0));
    new DataView(bytes.buffer).setUint32(16, 4096);
    const huge = "data:image/png;base64," + btoa(String.fromCharCode(...bytes));
    for (const previewImage of ["https://example.test/p.png", "data:image/svg+xml,<svg/>", huge])
      expect(tooltipAttrs({ title: "Page", previewImage, previewLabel: "Captured" })).not.toHaveProperty(
        "data-tooltip-preview",
      );
    expect(tooltipAttrs({ title: "Page", previewImage: image })).not.toHaveProperty("data-tooltip-preview");
  });
});

describe("TooltipHost on cut-off text", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  /** jsdom lays nothing out: give `el` the widths a browser would. */
  const widths = (el: HTMLElement, scroll: number, client: number) => {
    Object.defineProperty(el, "scrollWidth", { configurable: true, value: scroll });
    Object.defineProperty(el, "clientWidth", { configurable: true, value: client });
  };

  const hover = (el: Element) => {
    fireEvent.pointerOver(el);
    act(() => {
      vi.advanceTimersByTime(TOOLTIP_DELAY);
    });
    return screen.queryByRole("tooltip")?.textContent ?? null;
  };

  it("shows the whole text only while it is cut off", () => {
    render(
      <>
        <TooltipHost />
        <div style={{ textOverflow: "ellipsis", overflow: "hidden" }} data-testid="row">
          <span>origin/feature/REQ-126-明细汇总多选</span>
        </div>
      </>,
    );
    const row = screen.getByTestId("row");
    widths(row, 300, 120);
    expect(hover(row.firstElementChild!)).toBe("origin/feature/REQ-126-明细汇总多选");
    fireEvent.pointerOut(row);

    widths(row, 120, 120);
    expect(hover(row.firstElementChild!)).toBeNull();
  });

  it("leaves text with a title alone, and text without an ellipsis; adds its own tooltip beside it", () => {
    render(
      <>
        <TooltipHost />
        <div style={{ textOverflow: "ellipsis" }} title="native" data-testid="titled">
          long name
        </div>
        <div style={{ textOverflow: "ellipsis" }} data-no-tooltip="" data-testid="opted-out">
          long name
        </div>
        <div style={{ textOverflow: "clip" }} data-testid="clipped">
          long name
        </div>
        <div style={{ textOverflow: "ellipsis" }} data-testid="own" {...tooltipAttrs("Own tooltip", undefined, true)}>
          long name
        </div>
      </>,
    );
    for (const id of ["titled", "opted-out", "clipped", "own"]) widths(screen.getByTestId(id), 300, 120);
    expect(hover(screen.getByTestId("titled"))).toBeNull();
    expect(hover(screen.getByTestId("opted-out"))).toBeNull();
    expect(hover(screen.getByTestId("clipped"))).toBeNull();
    expect(hover(screen.getByTestId("own"))).toBe("long nameOwn tooltip");
  });
});

it("shows a tab's cut-off title whole, with the tab's own tooltip beside it", () => {
  vi.useFakeTimers();
  render(
    <>
      <TooltipHost />
      <div role="tab" {...tooltipAttrs("/repo/src/history/PscPrinted.js", undefined, true)}>
        <span style={{ textOverflow: "ellipsis" }} data-testid="label">
          历史记录: PscPrinted.js
        </span>
      </div>
    </>,
  );
  const label = screen.getByTestId("label");
  Object.defineProperty(label, "scrollWidth", { configurable: true, value: 300 });
  Object.defineProperty(label, "clientWidth", { configurable: true, value: 100 });
  fireEvent.pointerOver(label);
  act(() => {
    vi.advanceTimersByTime(TOOLTIP_DELAY);
  });
  expect(screen.getByRole("tooltip").textContent).toBe("历史记录: PscPrinted.js/repo/src/history/PscPrinted.js");
  cleanup();
  vi.useRealTimers();
});
