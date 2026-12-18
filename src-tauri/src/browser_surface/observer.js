(() => {
  if (window.top !== window || window.__coldwaveBrowserObserver) return;
  const token = Array.from(crypto.getRandomValues(new Uint32Array(4)), (x) => x.toString(16)).join("-");
  const consoleEntries = [];
  let revision = 0;
  let navigation = 0;
  let refs = new Map();
  let capturedRevision = -1;
  let marker;
  let interaction;
  const internal = new WeakSet();
  const isInternal = (node) => {
    for (let current = node; current; current = current.parentNode) if (internal.has(current)) return true;
    return false;
  };
  const changed = () => {
    revision += 1;
    refs.clear();
    interaction?.clear();
  };
  const observeChanges = (records) => {
    if (
      records.some((record) => {
        if (isInternal(record.target)) return false;
        return (
          record.type !== "childList" ||
          [...record.addedNodes, ...record.removedNodes].some((node) => !isInternal(node))
        );
      })
    )
      changed();
  };
  const observer = new MutationObserver(observeChanges);
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  addEventListener("scroll", changed, { capture: true, passive: true });
  addEventListener("resize", changed, { passive: true });
  const navigated = () => {
    navigation += 1;
    changed();
  };
  addEventListener("hashchange", navigated);
  addEventListener("popstate", navigated);
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function (...args) {
      const result = original.apply(this, args);
      navigated();
      return result;
    };
  }
  for (const level of ["log", "info", "warn", "error"]) {
    const original = console[level];
    console[level] = (...args) => {
      consoleEntries.push({
        level,
        text: args
          .slice(0, 4)
          .map((value) => {
            if (typeof value === "string") return value.slice(0, 1024);
            if (value === null || ["number", "boolean", "undefined"].includes(typeof value)) return String(value);
            return "[object]";
          })
          .join(" ")
          .slice(0, 1024),
      });
      if (consoleEntries.length > 80) consoleEntries.shift();
      original.apply(console, args);
    };
  }
  const state = () => {
    observeChanges(observer.takeRecords());
    return {
      token,
      navigation,
      revision,
      url: location.href,
      title: document.title.slice(0, 512),
      ready: document.readyState === "complete",
    };
  };
  const inspect = (snapshotToken) => {
    observeChanges(observer.takeRecords());
    refs = new Map();
    const nodes = [];
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
    let visits = 0;
    while (walker.nextNode() && visits++ < 2400 && nodes.length < 160) {
      const element = walker.currentNode;
      if (isInternal(element)) continue;
      const tag = element.tagName.toLowerCase();
      if (!/^(a|button|input|textarea|select|h[1-6]|p|label|img|summary)$/.test(tag) && !element.hasAttribute("role"))
        continue;
      const rect = element.getBoundingClientRect();
      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        rect.bottom < 0 ||
        rect.right < 0 ||
        rect.top > innerHeight ||
        rect.left > innerWidth
      )
        continue;
      const ref = `${snapshotToken}:${nodes.length}`;
      refs.set(ref, element);
      const text = ["input", "textarea", "select"].includes(tag) ? "" : (element.textContent || "").slice(0, 256);
      nodes.push({
        elementRef: ref,
        tag,
        role: (element.getAttribute("role") || "").slice(0, 80),
        name: (
          element.getAttribute("aria-label") ||
          element.getAttribute("alt") ||
          element.getAttribute("title") ||
          text
        ).slice(0, 256),
        text,
        bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      });
    }
    capturedRevision = revision;
    return {
      token,
      navigation,
      revision,
      inspection: {
        url: location.href,
        title: document.title.slice(0, 512),
        viewport: { width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio, scrollX, scrollY },
        nodes,
        console: consoleEntries.slice(-80),
      },
    };
  };
  const annotate = (ref) => {
    observeChanges(observer.takeRecords());
    const element = refs.get(ref);
    if (capturedRevision !== revision || !element?.isConnected) return false;
    const rect = element.getBoundingClientRect();
    if (!marker) {
      marker = document.createElement("div");
      internal.add(marker);
      marker.setAttribute("aria-hidden", "true");
      document.documentElement.append(marker);
    }
    marker.style.cssText =
      `position:fixed;pointer-events:none;z-index:2147483647;outline:2px solid Highlight;` +
      `left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;height:${rect.height}px;`;
    return true;
  };
  if (typeof createInteraction === "function")
    interaction = createInteraction({
      resolve: (ref) => {
        observeChanges(observer.takeRecords());
        const element = refs.get(ref);
        return capturedRevision === revision && element?.isConnected ? element : null;
      },
      registerInternal: (element) => internal.add(element),
      invalidate: changed,
    });
  Object.defineProperty(window, "__coldwaveBrowserObserver", {
    value: Object.freeze({ state, inspect, annotate, interaction }),
  });
})();
