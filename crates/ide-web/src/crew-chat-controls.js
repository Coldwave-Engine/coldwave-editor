(function (origin, initialEnabled, initialLabel) {
  if (location.origin !== origin || window.top !== window || window.__coldwaveCrewChatControls) return;
  let enabled = false,
    label = "",
    scheduled = false,
    closed = false;
  const owned = new Map();
  let pageHeaderButton = null;
  let pageHeaderMemberId = null;
  const identifier = (value) => /^[A-Za-z0-9_.-]{1,128}$/.test(value) && value !== "." && value !== "..";
  const crewRouteMemberId = () => {
    const match = /^\/(?:teams\/[A-Za-z0-9_.-]+\/)?crew\/([A-Za-z0-9_.-]+)(?:\/[A-Za-z0-9_.-]+)?\/?$/.exec(
      location.pathname,
    );
    return match && identifier(match[1]) ? match[1] : null;
  };
  const taskRouteId = () => {
    if (new URLSearchParams(location.search).has("agent")) return null;
    const match = /^\/tasks\/([A-Za-z0-9_.-]+)\/?$/.exec(location.pathname);
    return match && identifier(match[1]) && match[1] !== "new" ? match[1] : null;
  };
  const restore = (entry) => {
    entry.button.remove();
    entry.headerButton?.remove();
    for (const [node, display, priority] of entry.hidden) {
      if (display) node.style.setProperty("display", display, priority);
      else node.style.removeProperty("display");
    }
    entry.hidden = [];
  };
  const clearPageHeader = () => {
    if (pageHeaderButton) {
      pageHeaderButton.remove();
      pageHeaderButton = null;
      pageHeaderMemberId = null;
    }
  };
  const safe = (section, input, kind) => {
    if (kind === "task") {
      const id = taskRouteId();
      if (!id || !identifier(id) || input.readOnly || input.disabled) return null;
      if (section.querySelector(".att-tray,.warn-text,[role='alert']")) return null;
      const send = section.querySelector(".composer-bar button.send, .composer-bar button:last-child");
      if (!send || (send.disabled && input.value.trim()) || new TextEncoder().encode(input.value).length > 16000)
        return null;
      return id;
    }
    const isWorkspace = kind === "workspace";
    const id = isWorkspace ? input.id.slice("member-message-".length) : crewRouteMemberId();
    if (!id || !identifier(id) || input.readOnly || input.disabled) return null;
    if (isWorkspace) {
      if (!section.querySelector(`label[for="${input.id}"]`)) return null;
      if (section.querySelector(".att-tray,.member-workspace-warning")) return null;
    } else {
      if (new URLSearchParams(location.search).has("task")) return null;
      if (section.querySelector(".att-tray,.warn-text,[role='alert']")) return null;
    }
    const send = section.querySelector(".composer-bar button.send, .composer-bar button:last-child");
    if (!send || (send.disabled && input.value.trim()) || new TextEncoder().encode(input.value).length > 16000)
      return null;
    return id;
  };
  const findTargets = () => {
    const workspaceSections = document.querySelectorAll(".member-workspace-compose");
    if (workspaceSections.length === 1) {
      const section = workspaceSections[0],
        input = section.querySelector("textarea[id^='member-message-']");
      return input ? [{ section, input, kind: "workspace" }] : [];
    }
    if (workspaceSections.length > 1) return [];
    const crewId = crewRouteMemberId();
    if (crewId) {
      if (new URLSearchParams(location.search).has("task")) return [];
      const docks = document.querySelectorAll(".crew-page .crew-act .dock .dock-inner");
      if (docks.length !== 1) return [];
      const section = docks[0],
        input = section.querySelector(".composer textarea");
      return input ? [{ section, input, kind: "crew" }] : [];
    }
    const taskId = taskRouteId();
    if (taskId) {
      const docks = document.querySelectorAll(".task .dock .dock-inner");
      if (docks.length !== 1) return [];
      const section = docks[0],
        input = section.querySelector(".composer textarea");
      return input ? [{ section, input, kind: "task" }] : [];
    }
    return [];
  };
  const attachCrewHeaderButton = (crewPage, makeButton) => {
    const sideRow = crewPage?.querySelector(".crew-head-side .row");
    const crewTabs = crewPage?.querySelector(".crew-tabs");
    if (sideRow) {
      const headerButton = makeButton("header");
      sideRow.insertBefore(headerButton, sideRow.firstChild);
      return headerButton;
    }
    if (crewTabs) {
      const headerButton = makeButton("header");
      const grow = crewTabs.querySelector(".grow");
      if (grow) crewTabs.insertBefore(headerButton, grow.nextSibling);
      else crewTabs.appendChild(headerButton);
      return headerButton;
    }
    const headSide = crewPage?.querySelector(".crew-head-side");
    if (headSide) {
      const headerButton = makeButton("header");
      headSide.appendChild(headerButton);
      return headerButton;
    }
    return null;
  };
  function sync() {
    scheduled = false;
    if (closed) return;
    const targets = enabled ? findTargets() : [];
    const activeSections = new Set(targets.map((t) => t.section));
    for (const [section, entry] of owned) {
      if (!section.isConnected || !enabled || !activeSections.has(section) || !safe(section, entry.input, entry.kind)) {
        restore(entry);
        owned.delete(section);
      }
    }
    if (!enabled) {
      clearPageHeader();
      return;
    }
    let crewSectionHandled = false;
    for (const { section, input, kind } of targets) {
      const targetId = safe(section, input, kind);
      if (!targetId) continue;
      if (kind === "crew") crewSectionHandled = true;
      let entry = owned.get(section);
      if (!entry || entry.input !== input || entry.targetId !== targetId || entry.kind !== kind) {
        if (entry) restore(entry);
        const makeButton = (position) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn sm";
          btn.dataset.coldwaveCrewChat = "true";
          btn.dataset.coldwaveCrewChatPos = position;
          btn.addEventListener("click", () => {
            const currentId = safe(section, input, kind);
            if (!enabled || !currentId) return;
            if (kind === "task") {
              window.dispatchEvent(new CustomEvent("crew:open-task", { detail: { version: 1, taskId: currentId } }));
            } else {
              window.__coldwaveCrewChat?.select(currentId, input.value);
            }
          });
          return btn;
        };
        const button = makeButton("compose");
        let headerButton = null;
        if (kind === "workspace") {
          const header = section.closest(".member-workspace")?.querySelector(".member-workspace-head");
          if (header) {
            headerButton = makeButton("header");
            const detailsLink = header.querySelector("a.btn");
            if (detailsLink) header.insertBefore(headerButton, detailsLink);
            else header.appendChild(headerButton);
          }
        } else if (kind === "crew") {
          clearPageHeader();
          headerButton = attachCrewHeaderButton(section.closest(".crew-page"), makeButton);
        }
        entry = {
          input,
          kind,
          targetId,
          memberId: kind === "task" ? null : targetId,
          button,
          headerButton,
          hidden: [],
        };
        owned.set(section, entry);
        const hide =
          kind === "workspace"
            ? [
                section.querySelector(".composer"),
                section.querySelector(".member-workspace-suggestions"),
                section.querySelector(`label[for="${input.id}"]`),
              ]
            : [section.querySelector(".composer")];
        for (const node of hide.filter(Boolean)) {
          entry.hidden.push([node, node.style.getPropertyValue("display"), node.style.getPropertyPriority("display")]);
          node.style.setProperty("display", "none", "important");
        }
        section.insertBefore(button, section.querySelector(".composer"));
      }
      if (entry.button.textContent !== label) entry.button.textContent = label;
      if (entry.headerButton && entry.headerButton.textContent !== label) entry.headerButton.textContent = label;
    }
    const crewId = crewRouteMemberId();
    const crewPage = crewId && !crewSectionHandled ? document.querySelector(".crew-page") : null;
    if (crewPage && crewId && !crewPage.querySelector(".pill.st-archived")) {
      if (!pageHeaderButton || !pageHeaderButton.isConnected || pageHeaderMemberId !== crewId) {
        clearPageHeader();
        pageHeaderButton = attachCrewHeaderButton(crewPage, (position) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn sm";
          btn.dataset.coldwaveCrewChat = "true";
          btn.dataset.coldwaveCrewChatPos = position;
          btn.addEventListener("click", () => {
            const currentId = crewRouteMemberId();
            if (!enabled || !currentId) return;
            window.__coldwaveCrewChat?.select(currentId);
          });
          return btn;
        });
        pageHeaderMemberId = pageHeaderButton ? crewId : null;
      }
      if (pageHeaderButton && pageHeaderButton.textContent !== label) pageHeaderButton.textContent = label;
    } else {
      clearPageHeader();
    }
  }
  const schedule = () => {
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(sync);
    }
  };
  const observer = new MutationObserver(schedule);
  observer.observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["readonly", "disabled", "class"],
  });
  document.addEventListener("input", schedule, true);
  window.addEventListener("popstate", schedule);
  const controls = {
    setEnabled(value, title) {
      enabled = value === true && typeof title === "string" && title.trim().length > 0 && title.length <= 256;
      label = typeof title === "string" ? title : "";
      sync();
    },
    complete(memberId, draft) {
      if (!identifier(memberId) || typeof draft !== "string") return false;
      for (const [section, entry] of owned) {
        if (entry.memberId !== memberId) continue;
        const input = entry.input;
        if (!safe(section, input, entry.kind) || input.value !== draft) return false;
        // Only consume the copied revision after the IDE has persisted it; React owns the web draft.
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, "");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      }
      return false;
    },
  };
  Object.defineProperty(window, "__coldwaveCrewChatControls", { configurable: true, value: Object.freeze(controls) });
  if (initialEnabled === true && typeof initialLabel === "string" && initialLabel.trim().length > 0) {
    controls.setEnabled(true, initialLabel);
  }
  const dispose = () => {
    closed = true;
    observer.disconnect();
    document.removeEventListener("input", schedule, true);
    window.removeEventListener("popstate", schedule);
    clearPageHeader();
    for (const entry of owned.values()) restore(entry);
    owned.clear();
    delete window.__coldwaveCrewChatControls;
  };
  window.addEventListener("pagehide", dispose, { once: true });
  return dispose;
});
