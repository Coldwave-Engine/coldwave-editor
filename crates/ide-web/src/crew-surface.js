(function (origin) {
  if (location.origin !== origin || window.top !== window) return;
  const originalFetch = window.fetch.bind(window);
  let pending = false;
  let epoch = 0;
  let state = { state: "loading", account: null };
  Object.defineProperty(window, "__coldwaveCrewState", { get: () => state });
  async function probe() {
    if (pending) return;
    pending = true;
    const generation = epoch;
    try {
      const response = await originalFetch("/api/me", {
        credentials: "same-origin",
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      let next;
      if (response.status === 401) next = { state: "signed-out", account: null };
      else if (response.status === 403) next = { state: "access-required", account: null };
      else if (response.ok) {
        const me = await response.json();
        next =
          typeof me.username === "string" && me.username.trim()
            ? { state: "ready", account: me.username }
            : { state: "error", account: null };
      } else next = { state: "error", account: null };
      if (generation === epoch) state = next;
    } catch {
      if (generation === epoch) state = { state: "error", account: null };
    } finally {
      pending = false;
    }
  }
  window.fetch = async function (...args) {
    const response = await originalFetch(...args);
    const url = new URL(typeof args[0] === "string" || args[0] instanceof URL ? args[0] : args[0].url, location.href);
    if (url.origin === origin && url.pathname === "/api/logout" && response.ok) {
      epoch++;
      state = { state: "signed-out", account: null };
    } else if (url.origin === origin && url.pathname.startsWith("/api/") && response.status === 401) {
      epoch++;
      state = { state: "signed-out", account: null };
    } else if (url.origin === origin && url.pathname.startsWith("/api/") && response.ok && state.state !== "ready") {
      void probe();
    }
    return response;
  };
  void probe();
  const timer = setInterval(probe, 15000);
  window.addEventListener("focus", probe);
  window.addEventListener("popstate", probe);
  window.addEventListener("pagehide", () => clearInterval(timer), { once: true });
});
