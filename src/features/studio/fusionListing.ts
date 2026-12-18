/**
 * The machine code of a method as the system's disassembler lists it (`otool -tV`, or `objdump
 * -d`), read for colour: each line's address in the quiet colour of a comment, the instruction's
 * name as a keyword, registers as names, numbers as numbers, and a symbol a call goes to as a label.
 * No grammar the editor has reads such a listing as it is printed, so this small one does; the
 * WebAssembly text is read by the editor's own grammar for it.
 */
import { StreamLanguage, type StringStream } from "@codemirror/language";

interface Place {
  /** Where on the line: before the address, at the instruction's name, or after it. */
  at: "start" | "name" | "rest";
}

const REGISTER =
  /^(?:[xwvqdsbh]\d{1,2}|sp|lr|fp|xzr|wzr|pc|[re]?[abcd]x|[re]?[sd]i|[re]?[sb]p|r\d{1,2}[dwb]?|[xy]mm\d{1,2}|%\w+)\b/i;

export function machineToken(stream: StringStream, place: Place): string | null {
  if (stream.sol()) place.at = "start";
  if (stream.eatSpace()) return null;
  // A comment of the disassembler: `; symbol stub for: _memmove`, `// …`, `# …`.
  if (stream.match(/^(?:;|\/\/|#(?!0x|-?\d))/)) {
    stream.skipToEnd();
    return "comment";
  }
  if (place.at === "start") {
    place.at = "name";
    // `0000000000005bb4` (otool) or `1130:` (objdump).
    if (stream.match(/^[0-9a-f]{4,}:?(?=\s)/i)) return "comment";
  }
  if (place.at === "name" && stream.match(/^[a-z][\w.]*/i)) {
    place.at = "rest";
    return "keyword";
  }
  if (stream.match(/^_?w2c_\w+|^_\w+|^<[^>]+>/)) return "labelName";
  if (stream.match(/^[#$]?-?(?:0x[0-9a-f]+|\d+(?:\.\d+)?)\b/i)) return "number";
  if (stream.match(REGISTER)) return "variableName";
  if (stream.match(/^[a-z_][\w.]*/i)) return "variableName";
  stream.next();
  return "punctuation";
}

export const machineListing = StreamLanguage.define<Place>({
  name: "machine-listing",
  startState: () => ({ at: "start" }),
  token: machineToken,
  copyState: (place) => ({ ...place }),
});
