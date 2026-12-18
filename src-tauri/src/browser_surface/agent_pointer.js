/* eslint-disable no-unused-expressions -- Embedded as a factory by the native observer bootstrap. */
({ registerInternal }) => {
  let element;
  const clear = () => {
    element?.remove();
    element = undefined;
  };
  const show = (x, y, kind) => {
    if (!element) {
      element = document.createElement("div");
      registerInternal(element);
      element.setAttribute("data-coldwave-agent-pointer", "");
      element.setAttribute("aria-hidden", "true");
      // System colours remain legible on the target page, independently of its theme or host tokens.
      element.style.cssText =
        "position:fixed;pointer-events:none;z-index:2147483647;width:26px;height:33px;display:block;color:CanvasText;background:transparent;isolation:isolate;filter:drop-shadow(0 1px 2px Canvas);";
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 26 33");
      icon.setAttribute("width", "26");
      icon.setAttribute("height", "33");
      icon.style.cssText = "display:block;overflow:visible;";
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M1 1L1 25L7 19L12 29L17 26L12 17L22 17Z");
      path.style.cssText = "fill:currentColor;stroke:Canvas;stroke-width:2;stroke-linejoin:round;";
      icon.append(path);
      const halo = document.createElement("span");
      halo.style.cssText =
        "position:absolute;left:-10px;top:-10px;width:24px;height:24px;border:2px solid Highlight;border-radius:50%;background:Canvas;opacity:.75;z-index:-1;";
      element.append(halo, icon);
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches && typeof halo.animate === "function") {
        halo.animate(
          [
            { transform: "scale(.65)", opacity: 0.9 },
            { transform: "scale(1)", opacity: 0.75 },
          ],
          { duration: 180, easing: "ease-out" },
        );
      }
      document.documentElement.append(element);
    }
    // The arrow's tip, rather than its bounding-box centre, marks the validated action point.
    element.style.left = x - 1 + "px";
    element.style.top = y - 1 + "px";
    element.dataset.action = kind;
  };
  const visible = () => {
    const style = element && getComputedStyle(element);
    return (
      !!element?.isConnected && style.display !== "none" && style.visibility === "visible" && style.opacity !== "0"
    );
  };
  return Object.freeze({ show, clear, visible });
};
