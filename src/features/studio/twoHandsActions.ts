/** Land one change and ask the other hand to revise, or keep both for comparison. */
import { tx } from "@/platform/i18n";
import { type StudioAction } from "./actions";
import { landCopy, rebaseCopy, useCopies } from "./copies";
import { handConversation, sendHandMessage } from "./party";
import { errorText, PROJECT_CONTEXT } from "./model";
import { compareHands, currentTwoHands, useTwoHands } from "./twoHands";

export function twoHandsActions(): StudioAction[] {
  return [
    {
      id: "studio.twoHands.test",
      title: "Test two changes together",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        if (Array.isArray(arg) && arg.length === 2 && typeof arg[0] === "string" && typeof arg[1] === "string")
          await compareHands(arg[0], arg[1]);
      },
    },
    {
      id: "studio.twoHands.choose",
      title: "Choose a way for two changes",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const state = useTwoHands.getState();
        const result = currentTwoHands();
        if (!result || state.busy || useCopies.getState().busy || result.together?.passes !== false) return;
        if (arg === "hold") {
          useTwoHands.setState({ held: true });
          (await import("./twoHandsCompare")).openTwoHandsComparison();
          return;
        }
        if (arg !== 0 && arg !== 1) return;
        // Only evidence still shown may be acted on, and only as a test run now answers it.
        const tested = await compareHands(result.copies[0].copy, result.copies[1].copy);
        // No test ran (a hand is mid-command in its copy): what is kept is the earlier answer, and
        // nothing lands on that.
        if (!tested) {
          const live = useCopies.getState().copies;
          const held = result.copies.find((c) => live?.find((now) => now.copy === c.copy)?.busy);
          const who = held?.who ?? held?.copy;
          if (held)
            useTwoHands.setState({ error: tx`${who}'s copy is busy.`, errorOf: result.copies.map((c) => c.copy) });
          return;
        }
        const fresh = useTwoHands.getState().result;
        if (!fresh || fresh.together?.passes !== false) return;
        const chosen = fresh.copies[arg];
        const other = fresh.copies[arg === 0 ? 1 : 0];
        useTwoHands.setState({ busy: true, error: null, errorOf: fresh.copies.map((c) => c.copy) });
        try {
          await landCopy(chosen);
          if (useCopies.getState().said[chosen.copy]?.state !== "landed") {
            const said = useCopies.getState().said[chosen.copy];
            useTwoHands.setState({
              error: said ? [said.word, said.short].filter(Boolean).join(": ") : tx("The change was not landed."),
            });
            return;
          }
          // Build on the first hand's landing; the second way leaves the first copy for revision.
          if (arg === 0) {
            await rebaseCopy(other);
            const said = useCopies.getState().said[other.copy];
            if (said?.state !== "done") {
              useTwoHands.setState({
                error: said
                  ? [said.word, said.short].filter(Boolean).join(": ")
                  : tx("The change landed, but the other copy could not be updated."),
              });
              return;
            }
          }
          const who = other.who ?? other.copy;
          const line = fresh.together?.line ?? "";
          const text = tx`For ${who}: revise your change after this landing. The two changes passed alone. ${line}`;
          const task = handConversation(other.hand, other.who);
          if (!task || task.status === "archived" || ["starting", "running", "needsInput"].includes(task.status)) {
            useTwoHands.setState({ error: tx("The landing stands. Open a conversation to pass on the test result.") });
            return;
          }
          const opened = await sendHandMessage(task.id, text);
          if (opened === false)
            useTwoHands.setState({ error: tx("The landing stands. Open a conversation to pass on the test result.") });
        } catch (error) {
          useTwoHands.setState({ error: errorText(error) });
        } finally {
          useTwoHands.setState({ busy: false });
        }
      },
    },
    {
      id: "studio.twoHands.compare",
      title: "Compare two changes",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async () => (await import("./twoHandsCompare")).openTwoHandsComparison(),
    },
    {
      id: "studio.twoHands.compareClose",
      title: "Close the comparison of two changes",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async () => (await import("./twoHandsCompare")).closeTwoHandsComparison(),
    },
    {
      id: "studio.twoHands.fix",
      title: "Ask a hand to fix two changes",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        if (typeof arg === "string") return (await import("./twoHandsFix")).askTwoHandsFix(arg);
      },
    },
  ];
}
