import { afterEach, expect, it, vi } from "vitest";
import script from "../../../crates/ide-web/src/crew-chat-controls.js?raw";
let dispose: (() => void) | undefined;
const mount = () => {
  document.body.innerHTML = `<section class="member-workspace-compose"><div class="member-workspace-suggestions">suggestion</div><label for="member-message-merlin">Message Merlin</label><div class="composer"><textarea id="member-message-merlin">keep this draft</textarea><div class="composer-bar"><button>Send message</button></div></div></section>`;
};
const input = () => document.querySelector("textarea")!;
const composer = () => document.querySelector<HTMLElement>(".composer")!;
function start() {
  const select = vi.fn();
  Object.defineProperty(window, "__coldwaveCrewChat", { configurable: true, value: { select } });
  dispose = new Function(`return ${script}`)()(location.origin);
  const controls = (
    window as unknown as {
      __coldwaveCrewChatControls: {
        setEnabled(enabled: boolean, label: string): void;
        complete(memberId: string, draft: string): boolean;
      };
    }
  ).__coldwaveCrewChatControls;
  return { select, controls };
}
afterEach(() => {
  dispose?.();
  dispose = undefined;
  Reflect.deleteProperty(window, "__coldwaveCrewChat");
  document.body.innerHTML = "";
});
it("replaces the web composer only after registration and transfers the exact text on deliberate click", () => {
  mount();
  const { controls, select } = start();
  expect(composer().style.display).toBe("");
  controls.setEnabled(true, "Open in editor chat");
  expect(composer().style.display).toBe("none");
  expect(select).not.toHaveBeenCalled();
  document.querySelector<HTMLButtonElement>("[data-coldwave-crew-chat]")!.click();
  expect(select).toHaveBeenCalledExactlyOnceWith("merlin", "keep this draft");
  expect(input().value).toBe("keep this draft");
  controls.setEnabled(false, "Open in editor chat");
  expect(composer().style.display).toBe("");
  expect(input().value).toBe("keep this draft");
});
it.each([
  "<div class='att-tray'>pending image</div>",
  "<div class='member-workspace-warning'>Retry original message</div>",
])("preserves existing uploads and uncertain web messages: %s", (extra) => {
  mount();
  document.querySelector("section")!.insertAdjacentHTML("beforeend", extra);
  const { controls } = start();
  controls.setEnabled(true, "Open in editor chat");
  expect(composer().style.display).toBe("");
  expect(input().value).toBe("keep this draft");
  expect(document.querySelector("[data-coldwave-crew-chat]")).toBeNull();
});
it("only consumes an acknowledged revision and leaves newer user edits intact", () => {
  mount();
  const { controls } = start();
  controls.setEnabled(true, "Open in editor chat");
  input().value = "newer edit";
  expect(controls.complete("merlin", "keep this draft")).toBe(false);
  expect(input().value).toBe("newer edit");
  const change = vi.fn();
  input().addEventListener("input", change);
  expect(controls.complete("merlin", "newer edit")).toBe(true);
  expect(input().value).toBe("");
  expect(change).toHaveBeenCalledOnce();
});
it("restores the original composer if React introduces an uncertain send after registration", async () => {
  mount();
  const { controls } = start();
  controls.setEnabled(true, "Open in editor chat");
  document
    .querySelector("section")!
    .insertAdjacentHTML("beforeend", "<div class='member-workspace-warning'>Retry</div>");
  await vi.waitFor(() => expect(composer().style.display).toBe(""));
  expect(input().value).toBe("keep this draft");
});
it("surfaces Open in editor chat directly in the member header next to Full details so scrolling is unnecessary", () => {
  document.body.innerHTML = `<section class="member-workspace"><header class="member-workspace-head"><div class="member-workspace-identity"><h2>HAL</h2></div><a class="btn sm" href="/teams/bp/crew/hal">Full details</a></header><section class="member-workspace-compose"><div class="member-workspace-suggestions">suggestion</div><label for="member-message-hal">Message HAL</label><div class="composer"><textarea id="member-message-hal">hello hal</textarea><div class="composer-bar"><button>Send message</button></div></div></section></section>`;
  const { controls, select } = start();
  controls.setEnabled(true, "Open in editor chat");
  const headerBtn = document.querySelector<HTMLButtonElement>('[data-coldwave-crew-chat-pos="header"]');
  expect(headerBtn).not.toBeNull();
  expect(headerBtn?.nextElementSibling?.textContent).toBe("Full details");
  headerBtn!.click();
  expect(select).toHaveBeenCalledExactlyOnceWith("hal", "hello hal");
  controls.setEnabled(false, "Open in editor chat");
  expect(document.querySelector('[data-coldwave-crew-chat-pos="header"]')).toBeNull();
});
it("replaces the CrewPage Activity dock composer and adds a header Open in editor chat button", () => {
  history.pushState({}, "", "/teams/builder-platform/crew/hal");
  document.body.innerHTML = `<div class="crew-page"><header class="crew-head"><div class="crew-head-main"><div class="crew-id"><h1>HAL</h1></div><div class="crew-head-side"><div class="row nowrap"><button class="btn sm">Pause</button></div></div></div></header><nav class="crew-tabs"><a class="active">Activity</a><span class="grow"></span></nav><div class="crew-body"><div class="crew-act"><div class="task-col"><div class="dock"><div class="dock-inner"><div class="composer"><textarea placeholder="Tell HAL something…">hey hal from activity</textarea><div class="composer-bar"><div class="grow"><button type="button" aria-label="Attach"></button></div><button class="send" aria-label="Send"></button></div></div></div></div></div></div></div></div>`;
  try {
    const { controls, select } = start();
    controls.setEnabled(true, "Open in editor chat");
    expect(composer().style.display).toBe("none");
    const headerBtn = document.querySelector<HTMLButtonElement>('[data-coldwave-crew-chat-pos="header"]');
    const dockBtn = document.querySelector<HTMLButtonElement>('[data-coldwave-crew-chat-pos="compose"]');
    expect(headerBtn).not.toBeNull();
    expect(dockBtn).not.toBeNull();
    headerBtn!.click();
    expect(select).toHaveBeenCalledExactlyOnceWith("hal", "hey hal from activity");
    expect(controls.complete("hal", "hey hal from activity")).toBe(true);
    expect(input().value).toBe("");
  } finally {
    history.pushState({}, "", "/");
  }
});
it("replaces the TaskPage dock composer with Open in editor chat and keeps CrewPage header button across sub-tabs", async () => {
  history.pushState({}, "", "/tasks/t_UIY_Poc0d5BfrX");
  document.body.innerHTML = `<div class="task"><header class="task-top"><div class="t"><h1>Hal — shift</h1></div></header><div class="task-body"><div class="task-col"><div class="dock"><div class="dock-inner"><div class="composer"><textarea placeholder="Steer the agent…"></textarea><div class="composer-bar"><button class="send" disabled aria-label="Send"></button></div></div></div></div></div></div></div>`;
  const opened: string[] = [];
  const onOpenTask = (event: Event) => opened.push((event as CustomEvent).detail.taskId);
  window.addEventListener("crew:open-task", onOpenTask);
  try {
    const { controls, select } = start();
    controls.setEnabled(true, "Open in editor chat");
    expect(composer().style.display).toBe("none");
    const dockBtn = document.querySelector<HTMLButtonElement>('[data-coldwave-crew-chat-pos="compose"]');
    expect(dockBtn).not.toBeNull();
    dockBtn!.click();
    expect(opened).toEqual(["t_UIY_Poc0d5BfrX"]);

    history.pushState({}, "", "/teams/builder-platform/crew/cm_JGS53BuLl86N/work");
    document.body.innerHTML = `<div class="crew-page"><header class="crew-head"><div class="crew-head-main"><div class="crew-id"><h1>Hal</h1></div><div class="crew-head-side"><div class="row nowrap"><button class="btn sm">Pause</button></div></div></div></header><nav class="crew-tabs"><a class="active">Work</a><span class="grow"></span></nav></div>`;
    window.dispatchEvent(new PopStateEvent("popstate"));
    await vi.waitFor(() => {
      const headerBtn = document.querySelector<HTMLButtonElement>('[data-coldwave-crew-chat-pos="header"]');
      expect(headerBtn).not.toBeNull();
      headerBtn!.click();
      expect(select).toHaveBeenCalledExactlyOnceWith("cm_JGS53BuLl86N");
    });
  } finally {
    window.removeEventListener("crew:open-task", onOpenTask);
    history.pushState({}, "", "/");
  }
});
