/**
 * The conversation a game's column shows comes back with the game. Upstream's window knows the
 * open conversation for as long as the app runs; after a restart a game's column stood on the
 * page a new conversation starts from, and the one the person was in had to be found again in
 * Party. So each game keeps which conversation its column shows (none on the new page),
 * and as the game opens, once its conversations have loaded, that one is opened again if it is
 * still there to open.
 */
import { openTask, useAgents } from "@/features/agents/store";
import { keepKeysWithGame } from "./focus";
import { useStudioLayout } from "./layout";

const STORAGE_KEY = "coldwave.studio.conversation.1";

function readAll(): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The conversation the game in `root` showed last, or null: the page a new one starts from. */
export function keptConversation(root: string): string | null {
  const id = readAll()[root];
  return typeof id === "string" && id ? id : null;
}

function keep(root: string, id: string | null) {
  try {
    const all = readAll();
    if (id) all[root] = id;
    else delete all[root];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable: it is kept for this session by the window itself */
  }
}

/**
 * While the game in `root` is open: opens the conversation it showed last, once the game's
 * conversations have loaded, and from then on keeps the one its column shows. Returns the stop.
 */
export function watchKeptConversation(root: string): () => void {
  // Nothing is kept before the one kept has been looked for: the window starts on no
  // conversation, and that is not the person's choice of the new page.
  let looked = false;
  const look = () => {
    const agents = useAgents.getState();
    const layout = useStudioLayout.getState().layout;
    // Not before the game's window is up with its conversation beside it (a conversation opened
    // earlier would be a tab among the files), nor before the conversations are there.
    if (looked || !layout || !agents.loaded || agents.sessionLocation !== "toolWindow") return;
    looked = true;
    const id = keptConversation(root);
    const task = id ? useAgents.getState().tasks.get(id) : undefined;
    // A conversation put away has no composer: the page a new one starts from stands instead.
    if (!task || task.status === "archived") return;
    // The game keeps its keys: the conversation coming back is not the person going to it.
    if (layout === "studio") keepKeysWithGame();
    openTask(task.id);
  };
  look();
  const offLayout = useStudioLayout.subscribe(look);
  const offAgents = useAgents.subscribe((s, was) => {
    if (!looked) return look();
    // The project closing empties the window's conversations (`loaded` goes with them): not a choice.
    if (!s.loaded || (s.docked === was.docked && s.homeOpen === was.homeOpen)) return;
    keep(root, s.docked);
  });
  return () => {
    offLayout();
    offAgents();
  };
}
