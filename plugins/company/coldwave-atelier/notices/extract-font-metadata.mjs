import fs from "node:fs";
import path from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { format } from "oxfmt";

// Read the untransformed name table in WOFF2; never install or modify a font.
const tags = [
  "cmap",
  "head",
  "hhea",
  "hmtx",
  "maxp",
  "name",
  "OS/2",
  "post",
  "cvt ",
  "fpgm",
  "glyf",
  "loca",
  "prep",
  "CFF ",
  "VORG",
  "EBDT",
  "EBLC",
  "gasp",
  "hdmx",
  "kern",
  "LTSH",
  "PCLT",
  "VDMX",
  "vhea",
  "vmtx",
  "BASE",
  "GDEF",
  "GPOS",
  "GSUB",
  "EBSC",
  "JSTF",
  "MATH",
  "CBDT",
  "CBLC",
  "COLR",
  "CPAL",
  "SVG ",
  "sbix",
  "acnt",
  "avar",
  "bdat",
  "bloc",
  "bsln",
  "cvar",
  "fdsc",
  "feat",
  "fmtx",
  "fvar",
  "gvar",
  "hsty",
  "just",
  "lcar",
  "mort",
  "morx",
  "opbd",
  "prop",
  "trak",
  "Zapf",
  "Silf",
  "Glat",
  "Gloc",
  "Feat",
  "Sill",
];
const directory = path.dirname(fileURLToPath(import.meta.url));
const fonts = path.resolve(directory, "../web-src/node_modules/@excalidraw/excalidraw/dist/prod/fonts");
function metadata(file) {
  const data = fs.readFileSync(file);
  if (data.toString("ascii", 0, 4) !== "wOF2") throw Error("Expected WOFF2");
  let position = 48;
  let offset = 0;
  let nameTable;
  const read128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = data[position++];
      value = value * 128 + (byte & 127);
      if (!(byte & 128)) return value;
    }
    throw Error("Invalid UIntBase128");
  };
  for (let i = 0; i < data.readUInt16BE(12); i++) {
    const flags = data[position++];
    let tag;
    if ((flags & 63) === 63) {
      tag = data.toString("ascii", position, position + 4);
      position += 4;
    } else tag = tags[flags & 63];
    let length = read128();
    const transform = flags >> 6;
    const transformed = tag === "glyf" || tag === "loca" ? transform === 0 : transform !== 0;
    if (transformed) length = read128();
    if (tag === "name") {
      if (transformed) throw Error("Unexpected transformed name table");
      nameTable = { offset, length };
    }
    offset += length;
  }
  if (!nameTable) throw Error("Missing name table");
  const uncompressed = brotliDecompressSync(data.subarray(position, position + data.readUInt32BE(20)));
  const table = uncompressed.subarray(nameTable.offset, nameTable.offset + nameTable.length);
  const strings = table.readUInt16BE(4);
  const records = [];
  for (let i = 0; i < table.readUInt16BE(2); i++) {
    const at = 6 + i * 12;
    const platform = table.readUInt16BE(at);
    const id = table.readUInt16BE(at + 6);
    if (![0, 1, 2, 5, 13, 14].includes(id)) continue;
    const start = strings + table.readUInt16BE(at + 10);
    const bytes = Buffer.from(table.subarray(start, start + table.readUInt16BE(at + 8)));
    const text = platform === 0 || platform === 3 ? bytes.swap16().toString("utf16le") : bytes.toString("latin1");
    if (!records.some((r) => r.id === id && r.text === text)) records.push({ id, text });
  }
  return records;
}
const families = [];
for (const family of fs.readdirSync(fonts).sort()) {
  const files = fs
    .readdirSync(path.join(fonts, family))
    .filter((file) => file.endsWith(".woff2"))
    .sort();
  const variants = [];
  for (const file of files) {
    const records = metadata(path.join(fonts, family, file));
    const matching = variants.find((variant) => JSON.stringify(variant.records) === JSON.stringify(records));
    if (matching) matching.files.push(file);
    else variants.push({ files: [file], records });
  }
  families.push({ family, variants });
}
const report = {
  nameIds: { 0: "copyright", 1: "family", 2: "subfamily", 5: "version", 13: "license", 14: "licenseURL" },
  families,
};
const { printWidth } = JSON.parse(fs.readFileSync(path.resolve(directory, "../../../../.oxfmtrc.json"), "utf8"));
const formatted = await format("font-metadata.json", JSON.stringify(report), { printWidth });
if (formatted.errors.length) throw new Error("Could not format generated font metadata");
fs.writeFileSync(path.join(directory, "font-metadata.json"), formatted.code);
for (const [family, nameId, filename] of [
  ["ComicShanns", 0, "ComicShanns-MIT.txt"],
  ["Virgil", 13, "Virgil-embedded-OFL.txt"],
  ["Cascadia", 13, "Cascadia-embedded-license.txt"],
]) {
  const record = families
    .find((entry) => entry.family === family)
    .variants[0].records.find((entry) => entry.id === nameId);
  fs.writeFileSync(path.join(directory, filename), record.text);
}
console.log(
  JSON.stringify({
    families: families.length,
    files: families.flatMap((f) => f.variants).reduce((total, v) => total + v.files.length, 0),
  }),
);
