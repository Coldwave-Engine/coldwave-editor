/**
 * Notes pinned on things, in the picture (Party): a small pin at a thing's corner with how many
 * open notes it holds; pressed, a card of its notes, each with who wrote it, at which moment, the
 * and Resolve. A reply to an agent is Ask on the note: it goes to the one composer (askAgent.ts)
 * with the note carried whole. Pinning one is the action studio.note.add, on the picked thing at the game's step.
 * Until the engine keeps notes, the card says they are kept in this editor.
 */
import { useEffect } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { AskAgentButton } from "./AskAgentButton";
import { useDrawn } from "./HandsOnPicture";
import { boxOnPicture } from "./model";
import type { Size } from "./model";
import { notesByThing, noteText, readNotes, useNotes, type Note } from "./partyNotes";
import { useStudio } from "./store";
import { clock } from "./time";
import styles from "./PartyNotes.module.css";

/**
 * A press, a click or a key on a note is the note's: the stage it is drawn in does not pick,
 * take the pointer, or take the keys for the game while a note is written.
 */
const keep = (e: { stopPropagation: () => void }) => e.stopPropagation();
const keepFromStage = {
  onPointerDown: keep,
  onClick: keep,
  onDoubleClick: keep,
  onKeyDown: keep,
  onKeyUp: keep,
  onContextMenu: keep,
  onFocus: keep,
  onBlur: keep,
};

function Field({
  id,
  label,
  onSend,
  send,
}: {
  id: string;
  label: string;
  send: string;
  onSend: (text: string) => void;
}) {
  const text = useNotes((s) => s.drafts[id] ?? "");
  const setText = (value: string) => useNotes.setState((s) => ({ drafts: { ...s.drafts, [id]: value } }));
  const go = () => {
    if (!text.trim()) return;
    onSend(text.trim());
    setText("");
  };
  return (
    <div className={styles.field}>
      <input
        type="text"
        aria-label={label}
        placeholder={label}
        value={text}
        // In the caret without moving the picture under it.
        ref={(el) => {
          if (el && !el.dataset.focused) {
            el.dataset.focused = "";
            el.focus({ preventScroll: true });
          }
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) go();
          if (e.key === "Escape") void executeAction("studio.note.open", { id: null });
        }}
      />
      <button type="button" className={clsx(kit.btn, kit.forward)} disabled={!text.trim()} onClick={go}>
        {send}
      </button>
    </div>
  );
}

function NoteCard({ notes, thing }: { notes: Note[]; thing: string }) {
  const tx = useTx();
  const kept = useNotes((s) => s.kept);
  const first = notes[0]!;
  const when = first.step === null ? null : tx`at ${clock(first.step)}`;
  return (
    <div className={styles.card} role="dialog" aria-label={tx`Notes on ${thing}`} data-testid="note-card">
      <div className={styles.head}>
        <b>{thing}</b>
        {when && <span>{when}</span>}
        <span className={kit.grow} />
        <button
          type="button"
          className={styles.close}
          aria-label={tx("Close")}
          onClick={() => void executeAction("studio.note.open", { id: null })}
        >
          <Icon name="x" small />
        </button>
      </div>
      {notes.map((note) => (
        <div key={note.id} className={styles.note} data-note={note.id}>
          <p>
            <b>{note.by}</b> {note.text}
          </p>
          <div className={styles.acts}>
            <AskAgentButton
              about={{
                words: tx`About the note on ${thing}: ${note.text}`,
                thing,
                step: note.step ?? undefined,
                said: { label: tx("the note"), text: noteText(note) },
              }}
            />
            <span className={kit.grow} />
            <button
              type="button"
              className={clsx(kit.btn, kit.quiet)}
              onClick={() => void executeAction("studio.note.resolve", { id: note.id })}
            >
              {tx("Resolve")}
            </button>
          </div>
        </div>
      ))}
      {kept === "here" && <p className={styles.kept}>{tx("Kept in this editor until the engine keeps notes.")}</p>}
    </div>
  );
}

export function NotesOnPicture({ picture }: { picture: Size }) {
  const tx = useTx();
  const notes = useNotes((s) => s.notes);
  const open = useNotes((s) => s.open);
  const writing = useNotes((s) => s.writing);
  const project = useStudio((s) => s.project);
  const entities = useStudio((s) => s.entities);
  useEffect(() => {
    void readNotes();
  }, [project]);
  const pinned = notesByThing(notes);
  const drawn = useDrawn(pinned.size > 0 || writing !== null, picture);
  const at = (name: string) => {
    const id = entities.find((e) => e.name === name)?.id;
    const box = id ? drawn.find((b) => b.id === id) : undefined;
    return box ? boxOnPicture(box, picture) : null;
  };
  const place = (spot: { left: number; top: number; width: number }) => ({
    left: `${spot.left + spot.width}%`,
    top: `${spot.top}%`,
  });
  // A thing in the lower half has its card over the pin, a thing at the right its card to the left.
  const side = (spot: { left: number; top: number; width: number }) => ({
    "data-up": spot.top > 50 || undefined,
    "data-left": spot.left + spot.width > 70 || undefined,
  });
  const writingAt = writing?.thing ? at(writing.thing) : null;
  return (
    <>
      {[...pinned.entries()].map(([thing, on]) => {
        const spot = at(thing);
        if (!spot) return null;
        const shown = on.some((n) => n.id === open);
        return (
          <span key={thing} {...side(spot)} className={styles.pinAt} {...keepFromStage} style={place(spot)}>
            <button
              type="button"
              className={styles.pin}
              aria-expanded={shown}
              aria-label={on.length === 1 ? tx`1 note on ${thing}` : tx`${on.length} notes on ${thing}`}
              data-note-pin={thing}
              onClick={() => void executeAction("studio.note.open", { id: shown ? null : on[0]!.id })}
            >
              {on.length}
            </button>
            {shown && <NoteCard notes={on} thing={thing} />}
          </span>
        );
      })}
      {writing?.thing && writingAt && (
        <span {...side(writingAt)} className={styles.pinAt} {...keepFromStage} style={place(writingAt)}>
          <span className={styles.pin} data-writing="">
            <Icon name="plus" small />
          </span>
          <div className={styles.card} role="dialog" aria-label={tx`A note on ${writing.thing}`}>
            <div className={styles.head}>
              <b>{writing.thing}</b>
              {writing.step !== null && <span>{tx`at ${clock(writing.step)}`}</span>}
            </div>
            <Field
              id={`new:${writing.thing}`}
              label={tx("A note for the Party")}
              send={tx("Pin")}
              onSend={(text) =>
                void executeAction("studio.note.pin", { thing: writing.thing, step: writing.step, text })
              }
            />
          </div>
        </span>
      )}
    </>
  );
}
