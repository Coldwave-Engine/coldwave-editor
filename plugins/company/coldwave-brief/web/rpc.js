(() => {
  const bridge = window.openidea;
  const pending = new Map();
  let sequence = 0;
  let root;
  let epoch = 0;
  bridge?.onMessage?.((raw) => {
    let reply;
    try {
      reply = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
      return;
    }
    if (reply?.op === "auth-changed") {
      window.dispatchEvent(new CustomEvent("brief-auth-changed"));
      return;
    }
    if (reply?.type === "seed") {
      if (root && reply.root !== root) {
        epoch++;
        for (const entry of pending.values()) {
          clearTimeout(entry.timer);
          entry.reject({ code: "project_changed", uncertain: false });
        }
        pending.clear();
      }
      window.dispatchEvent(new CustomEvent("brief-seed", { detail: reply }));
      return;
    }
    const entry = pending.get(reply?.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(reply.id);
    if (entry.epoch !== epoch) {
      entry.reject({ code: "project_changed", uncertain: false });
      return;
    }
    if (entry.method === "init" && !reply.error) root = reply.root || reply.result?.root;
    else if (root && reply.root !== root) {
      entry.reject({ code: "project_changed", uncertain: false });
      return;
    }
    if (reply.error) entry.reject(reply.error);
    else if (Object.hasOwn(reply, "result")) entry.resolve(reply.result);
    else entry.reject({ code: "invalid_response" });
  });
  window.briefRequest = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (!bridge?.postMessage || !bridge?.onMessage) {
        reject({ code: "bridge_unavailable" });
        return;
      }
      if (method === "init") epoch++;
      const id = `brief-${Date.now()}-${++sequence}`;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject({ code: "request_timeout" });
      }, 90000);
      pending.set(id, { resolve, reject, timer, method, epoch });
      try {
        bridge.postMessage(JSON.stringify({ id, method, params, ...(method !== "init" ? { root } : {}) }));
      } catch {
        clearTimeout(timer);
        pending.delete(id);
        reject({ code: "transport_error" });
      }
    });
})();
