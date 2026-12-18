(function (origin, managed) {
  if (location.origin !== origin || window.top !== window) return;
  let hidden = null;
  let pending = null;
  let disposed = false;
  const originalFetch = window.fetch.bind(window);
  function restore() {
    if (hidden) {
      hidden.footer.hidden = false;
      if (hidden.display) hidden.footer.style.setProperty("display", hidden.display, hidden.priority);
      else hidden.footer.style.removeProperty("display");
    }
    hidden = null;
  }
  function update() {
    const candidates = document.querySelectorAll("aside.sb > .sb-foot");
    const footer = candidates.length === 1 ? candidates[0] : null;
    const known = footer?.querySelector(":scope > button.sb-user > .who > .name");
    if (hidden && (hidden.footer !== footer || !known || !managed)) restore();
    if (managed && known && !footer.hidden) {
      hidden = {
        footer,
        display: footer.style.getPropertyValue("display"),
        priority: footer.style.getPropertyPriority("display"),
      };
      footer.hidden = true;
      footer.style.setProperty("display", "none", "important");
    }
  }
  const observer = new MutationObserver(update);
  observer.observe(document, { childList: true, subtree: true });
  update();
  const account = Object.freeze({
    get managed() {
      return managed;
    },
    setManaged(value) {
      if (disposed || typeof value !== "boolean") return false;
      managed = value;
      update();
      return true;
    },
    async signOut() {
      if (disposed || pending || location.origin !== origin) return false;
      const controller = new AbortController();
      pending = controller;
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await originalFetch("/api/logout", {
          method: "POST",
          credentials: "same-origin",
          redirect: "error",
          headers: { "Content-Type": "application/json", "X-Crew": "1" },
          body: "{}",
          signal: controller.signal,
        });
        return !disposed && response.ok;
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
        pending = null;
      }
    },
  });
  Object.defineProperty(window, "__coldwaveCrewAccount", { value: account, configurable: true });
  function dispose() {
    disposed = true;
    pending?.abort();
    observer.disconnect();
    restore();
    if (window.__coldwaveCrewAccount === account) delete window.__coldwaveCrewAccount;
    window.removeEventListener("pagehide", dispose);
  }
  window.addEventListener("pagehide", dispose, { once: true });
  return dispose;
});
