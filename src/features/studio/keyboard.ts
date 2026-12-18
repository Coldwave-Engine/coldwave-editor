/**
 * Keyboard play, the pure part: which keys of the keyboard the game's key map means, and
 * what the held keys make each action's value. The map and the key names are both the
 * engine's answer (`input.keys`); nothing here reads the project file or knows a key name.
 */
import type { EngineKeys } from "@/platform/ipc";

/**
 * One line of the game's key map with its keys as `KeyboardEvent.code`, the physical key,
 * so W is W on every keyboard layout: a button (`key`) or an axis (`negative`, `positive`).
 */
export interface KeyBinding {
  action: string;
  player: number;
  key?: string;
  negative?: string;
  positive?: string;
}

export interface InputValue {
  player: number;
  action: string;
  value: number;
}

/**
 * The engine's key map in keyboard codes, translated with the engine's own list of names.
 * A project may write a name in either case. A key the list does not name is left out, and
 * so is a line left with no key at all.
 */
export function resolveKeys(answer: EngineKeys): KeyBinding[] {
  const codes = new Map(answer.names.map((n) => [n.name.toLowerCase(), n.code]));
  const code = (name: string | null) => (name ? codes.get(name.toLowerCase()) : undefined);
  const out: KeyBinding[] = [];
  for (const k of answer.keys) {
    const binding: KeyBinding = { action: k.action, player: k.player };
    const key = code(k.key);
    const negative = code(k.negative);
    const positive = code(k.positive);
    if (key) binding.key = key;
    else if (negative || positive) Object.assign(binding, negative && { negative }, positive && { positive });
    else continue;
    out.push(binding);
  }
  return out;
}

/** One action of the key map as a person reads it: its keys by the names the project writes. */
export interface KeyLine {
  player: number;
  action: string;
  /** A button's key, or an axis as its two keys ("A / D"); each binding once. */
  keys: string[];
  /** The line of the pointer's place: `action` is its two actions, and it has no keys. */
  pointer?: true;
}

/** The key map as lines, one per player and action, in the engine's order. */
export function keyLines(answer: EngineKeys): KeyLine[] {
  const out: KeyLine[] = [];
  for (const k of answer.keys) {
    const said = k.key ?? [k.negative ?? "", k.positive ?? ""].filter(Boolean).join(" / ");
    if (!said) continue;
    const line = out.find((l) => l.player === k.player && l.action === k.action);
    if (!line) out.push({ player: k.player, action: k.action, keys: [said] });
    else if (!line.keys.includes(said)) line.keys.push(said);
  }
  const pointer = answer.pointer;
  if (pointer) out.push({ player: pointer.player, action: `${pointer.x} ${pointer.y}`, keys: [], pointer: true });
  return out;
}

/** Whether the map gives the key with this code a meaning. */
export function isBound(map: readonly KeyBinding[], code: string): boolean {
  return map.some((b) => b.key === code || b.negative === code || b.positive === code);
}

const inputKey = (player: number, action: string) => `${player}:${action}`;

/**
 * Every action of the map with the value the held keys give it: a button is 1 while its key
 * is down; an axis is -1, 0 or 1, and both of its keys down is 0. A stick bound by its name
 * (`sticks`, -1 to 1) gives its own value. Two bindings of one action add up, kept within -1 to 1.
 */
export function inputValues(
  map: readonly KeyBinding[],
  held: ReadonlySet<string>,
  sticks: ReadonlyMap<string, number> = new Map(),
): Map<string, InputValue> {
  const down = (code: string | undefined) => code !== undefined && held.has(code);
  const out = new Map<string, InputValue>();
  for (const b of map) {
    const button = (key: string) => sticks.get(key) ?? (down(key) ? 1 : 0);
    const value = b.key ? button(b.key) : (down(b.positive) ? 1 : 0) - (down(b.negative) ? 1 : 0);
    const id = inputKey(b.player, b.action);
    const sum = (out.get(id)?.value ?? 0) + value;
    out.set(id, { player: b.player, action: b.action, value: Math.max(-1, Math.min(1, sum)) });
  }
  return out;
}

/** The inputs whose value differs from what was last sent (an action never sent counts as 0). */
export function changedInputs(
  sent: ReadonlyMap<string, InputValue>,
  now: ReadonlyMap<string, InputValue>,
): InputValue[] {
  const out: InputValue[] = [];
  for (const [id, input] of now) if ((sent.get(id)?.value ?? 0) !== input.value) out.push(input);
  return out;
}
