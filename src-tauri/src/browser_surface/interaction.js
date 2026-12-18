/* eslint-disable no-unused-expressions -- Embedded as a factory expression by the native observer bootstrap. */
({ resolve, registerInternal, invalidate }) => {
  class ActionError extends Error {}
  let pending;
  const pointer = createAgentPointer({ registerInternal });
  let serial = 0;
  let previous;
  const clear = (id) => {
    if (id !== undefined && pending?.id !== id) return;
    pending = undefined;
    pointer.clear();
  };
  const fail = (error) => {
    clear();
    return { ok: false, error };
  };
  const validate = (ref, kind, expected) => {
    const element = resolve(ref);
    if (!element) throw new ActionError("Browser element changed. Take a new snapshot before trying again.");
    const style = getComputedStyle(element);
    if (
      element.closest("[inert]") ||
      element.matches(":disabled") ||
      element.getAttribute("aria-disabled") === "true" ||
      style.display === "none" ||
      style.visibility !== "visible" ||
      style.pointerEvents === "none" ||
      style.opacity === "0"
    ) {
      throw new ActionError(
        "This control is hidden, disabled or inert. Make it available manually and take a new snapshot.",
      );
    }
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).opacity === "0") {
        throw new ActionError("This control is hidden by its container. Make it visible and take a new snapshot.");
      }
    }
    const tag = element.tagName.toLowerCase();
    if (kind === "type") {
      if (
        !["input", "textarea"].includes(tag) ||
        (tag === "input" && !["text", "search", "email", "url", "tel", "password"].includes(element.type))
      ) {
        throw new ActionError("Text entry supports plain text inputs and textareas only. Use this control manually.");
      }
      if (element.readOnly) throw new ActionError("This text control is read-only. Choose an editable control.");
    } else if (kind === "click") {
      if (
        !["a", "button", "input", "textarea", "summary"].includes(tag) &&
        !["button", "link", "checkbox", "radio", "tab", "menuitem"].includes(element.getAttribute("role"))
      ) {
        throw new ActionError("This element does not expose a supported DOM activation. Use it manually.");
      }
      if (
        tag === "input" &&
        ["file", "color", "date", "datetime-local", "month", "time", "week"].includes(element.type)
      ) {
        throw new ActionError("Native picker controls require manual input.");
      }
      if (typeof element.click !== "function")
        throw new ActionError("This control does not support DOM activation. Use it manually.");
    } else throw new ActionError("Unsupported Browser action. Use click or type.");
    const rect = element.getBoundingClientRect();
    const left = Math.max(rect.left, 0),
      right = Math.min(rect.right, innerWidth);
    const top = Math.max(rect.top, 0),
      bottom = Math.min(rect.bottom, innerHeight);
    if (right <= left || bottom <= top)
      throw new ActionError("This control is outside the visible page. Scroll manually and take a new snapshot.");
    if (expected && ["x", "y", "width", "height"].some((key) => Math.abs(rect[key] - expected[key]) > 0.5)) {
      throw new ActionError("This control moved. Take a new snapshot before trying again.");
    }
    const x = (left + right) / 2,
      y = (top + bottom) / 2;
    const hit = document.elementFromPoint(x, y);
    if (hit !== element && !element.contains(hit))
      throw new ActionError("Another element covers this control. Dismiss it manually and take a new snapshot.");
    return { element, x, y, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
  };
  const requirePointer = () => {
    if (!pointer.visible()) {
      throw new ActionError("Browser action indicator is hidden. Take a new snapshot before trying again.");
    }
  };
  const prepare = (ref, kind, ticket = ++serial) => {
    clear();
    try {
      if (!Number.isSafeInteger(ticket) || ticket <= 0) throw new ActionError("Invalid action ticket.");
      const target = validate(ref, kind);
      const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
      pending = {
        id: ticket,
        ref,
        kind,
        rect: target.rect,
        x: target.x,
        y: target.y,
        start: previous ?? { x: target.x, y: target.y },
        reducedMotion,
      };
      pointer.show(reducedMotion ? target.x : pending.start.x, reducedMotion ? target.y : pending.start.y, kind);
      return { ok: true, id: pending.id, reducedMotion };
    } catch (error) {
      return fail(error instanceof ActionError ? error.message : "Browser DOM action failed. Take a new snapshot.");
    }
  };
  const move = (id, progress) => {
    if (!pending || pending.id !== id)
      return { ok: false, error: "Browser action was cancelled. Take a new snapshot." };
    try {
      requirePointer();
      const target = validate(pending.ref, pending.kind, pending.rect);
      const fraction = pending.reducedMotion ? 1 : Math.min(1, Math.max(0, Number(progress)));
      if (!Number.isFinite(fraction)) throw new ActionError("Invalid action progress.");
      const x = pending.start.x + (target.x - pending.start.x) * fraction;
      const y = pending.start.y + (target.y - pending.start.y) * fraction;
      pointer.show(x, y, pending.kind);
      return { ok: true };
    } catch (error) {
      return fail(error instanceof ActionError ? error.message : "Browser DOM action failed. Take a new snapshot.");
    }
  };
  const commit = (id, text) => {
    if (!pending || pending.id !== id)
      return { ok: false, error: "Browser action was cancelled. Take a new snapshot." };
    try {
      requirePointer();
      const target = validate(pending.ref, pending.kind, pending.rect);
      if (pending.kind === "click") {
        target.element.click();
      } else {
        if (typeof text !== "string" || new TextEncoder().encode(text).length > 16384) {
          throw new ActionError("Text must be a string of at most 16 KiB.");
        }
        const element = target.element;
        if (element.maxLength >= 0 && text.length > element.maxLength) {
          throw new ActionError("Text exceeds this control's length limit. Use a shorter value.");
        }
        const proto = element.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
        const probe = element.cloneNode(false);
        setter.call(probe, text);
        if (probe.value !== text) {
          throw new ActionError(
            "This control cannot represent that text exactly. Use a supported value or edit manually.",
          );
        }
        element.focus({ preventScroll: true });
        if (
          !element.dispatchEvent(
            new InputEvent("beforeinput", {
              bubbles: true,
              cancelable: true,
              inputType: "insertReplacementText",
              data: text,
            }),
          )
        ) {
          throw new ActionError("The page refused this text edit. Inspect the control or use it manually.");
        }
        // Focus and beforeinput handlers can replace the element or change its eligibility.
        validate(pending.ref, pending.kind, pending.rect);
        setter.call(element, text);
        element.dispatchEvent(
          new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: text }),
        );
        element.dispatchEvent(new Event("change", { bubbles: true }));
      }
      previous = { x: target.x, y: target.y };
      return { ok: true, dispatched: true };
    } catch (error) {
      // Page event handlers are untrusted; do not return their thrown messages or input text.
      return {
        ok: false,
        error:
          error instanceof ActionError
            ? error.message
            : "Browser DOM action failed. Take a new snapshot before retrying; effects may already have occurred.",
      };
    } finally {
      clear(id);
      invalidate();
    }
  };
  for (const type of ["pointerdown", "keydown", "wheel"]) {
    addEventListener(
      type,
      (event) => {
        if (event.isTrusted) clear();
      },
      { capture: true, passive: true },
    );
  }
  return Object.freeze({ prepare, move, commit, clear });
};
