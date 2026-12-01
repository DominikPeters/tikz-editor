import type { GeneratedTexFont } from "../types.js";
import { readTfm, tfmToGeneratedTexFont, TexFontFileError, type TexTfmFont } from "./tfm.js";
import { placeVirtualFontPacket, readVirtualFont, type TexVirtualFont } from "./vf.js";
import { readType1, type1Glyph, type1PathToSvg, type TexType1Font } from "./type1.js";

/**
 * Builds a font the shaper and renderer can use from a TeX installation's
 * files, as pdfTeX finds and draws it: the TFM's metrics, and outlines from
 * the Type 1 font pdftex.map names (through a VF's packets when the font is
 * virtual, as the times and helvet packages' T1 and OT1 fonts are).
 */
export interface TexFontFileSource {
  /** A file by name, as kpsewhich finds it (`ptmr8t.tfm`, `pdftex.map`, `8r.enc`, `utmr8a.pfb`), or null. */
  read(file: string): Promise<Uint8Array | null>;
  /**
   * Where the files come from, as diagnostics name it after "not found in"
   * ("the font files of this web version"); without it, the TeX installation.
   */
  readonly label?: string;
}

export interface TexPdfMapEntry {
  readonly tfm: string;
  readonly psName: string;
  readonly fontFile?: string;
  readonly encodingFile?: string;
  /** pdfTeX's SlantFont: x' = x + slant y. */
  readonly slant: number;
  /** pdfTeX's ExtendFont: x' = extend x. */
  readonly extend: number;
}

/** pdftex.map's lines (pdfTeX manual, "map files"): tfm name, PostScript name, "instructions", <encoding, <font file. */
export function parsePdftexMap(text: string): Map<string, TexPdfMapEntry> {
  const entries = new Map<string, TexPdfMapEntry>();
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line || /^[%#*;]/u.test(line)) continue;
    const quoted = /"([^"]*)"/u.exec(line)?.[1] ?? "";
    const fields = line.replace(/"[^"]*"/gu, " ").split(/\s+/u).filter(Boolean);
    const [tfm, ...rest] = fields;
    if (!tfm) continue;
    const files = rest.filter(field => field.startsWith("<")).map(field => field.replace(/^<+\[?/u, ""));
    const psName = rest.find(field => !field.startsWith("<")) ?? tfm;
    const slant = Number(/(-?[\d.]+)\s+SlantFont/u.exec(quoted)?.[1] ?? 0);
    const extend = Number(/(-?[\d.]+)\s+ExtendFont/u.exec(quoted)?.[1] ?? 1);
    const encodingFile = files.find(file => file.endsWith(".enc"));
    const fontFile = files.find(file => /\.pf[ab]$/iu.test(file));
    if (!entries.has(tfm)) {
      entries.set(tfm, {
        tfm, psName,
        ...(fontFile !== undefined ? { fontFile } : {}),
        ...(encodingFile !== undefined ? { encodingFile } : {}),
        slant: Number.isFinite(slant) ? slant : 0,
        extend: Number.isFinite(extend) && extend !== 0 ? extend : 1,
      });
    }
  }
  return entries;
}

/** A PostScript encoding vector (.enc): 256 glyph names. */
export function parseEncodingVector(text: string): string[] {
  const body = text.replace(/%[^\n]*/gu, "");
  const open = body.indexOf("[");
  const close = body.indexOf("]", open);
  if (open < 0 || close < 0) throw new TexFontFileError("Encoding vector without [ ]");
  const names = [...body.slice(open + 1, close).matchAll(/\/([^\s/[\]]+)/gu)].map(match => match[1] ?? ".notdef");
  if (names.length !== 256) throw new TexFontFileError(`Encoding vector has ${names.length} names, not 256`);
  return names;
}

export interface TexFileFont {
  readonly font: GeneratedTexFont;
  /** A character's outline at 10pt in TeX points, y down ("" for none), by the font's character code. */
  readonly outline: (code: number) => string;
}

/** A raw (non-virtual) font's glyphs: its Type 1 program and the glyph name of each slot. */
interface RawFont {
  readonly tfm: TexTfmFont;
  readonly type1: TexType1Font;
  readonly names: readonly (string | undefined)[];
  readonly entry: TexPdfMapEntry | undefined;
}

const decoder = new TextDecoder("latin1");

// A source that returns the same bytes for a file again (a caching one, as
// tex-file-fonts.ts wraps the platform's in) has each parsed once: pdftex.map
// is long, and the 8t and 7t fonts of a family share one Type 1 font.
const parsed = new WeakMap<Uint8Array, unknown>();
function parsedOnce<T>(bytes: Uint8Array, parse: (bytes: Uint8Array) => T): T {
  if (parsed.has(bytes)) {
    // Each byte array is parsed by one parser only (a file name has one kind).
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
    return parsed.get(bytes) as T;
  }
  const value = parse(bytes);
  parsed.set(bytes, value);
  return value;
}

/**
 * A typewriter face's slot codes: cmtt's layout (OT1 typewriter faces such
 * as ot1-zi4r and pcrr7t) has ASCII in slots 33–126 and the visible space
 * ␣ in slot 32, where the OT1 table names roman's characters (“ in 92, –
 * in 123). Those stay the slots' later codes, as in TeX, whose
 * \textendash is slot 123 in any OT1 face. T1's table agrees already.
 */
export function typewriterSlotCodes(codingScheme: string, codes: (slot: number) => readonly number[]): (slot: number) => readonly number[] {
  if (!/TYPEWRITER/iu.test(codingScheme)) return codes;
  // OT1 sets ¡ and ¿ as the ligatures !` and ?`, which cmtt's layout makes
  // its slots 14 and 15 (roman's are 60 and 62, its < and >).
  const ot1 = codes(60).includes(0xa1);
  return (slot: number) => {
    if (ot1 && (slot === 14 || slot === 15)) return [...codes(slot), slot === 14 ? 0xa1 : 0xbf];
    if (slot < 32 || slot > 126) return codes(slot);
    const own = slot === 32 ? 0x2423 : slot;
    return [own, ...codes(slot).filter(code => code !== own && !(ot1 && (code === 0xa1 || code === 0xbf)))];
  };
}

/**
 * Reads the font `name` (a TFM name such as `ptmr8t`). `codes` gives the
 * code points of each slot when the font's encoding has a Unicode table
 * (encodings.ts); without it the font is keyed by slot.
 */
export async function loadTexFontFromFiles(
  name: string,
  files: TexFontFileSource,
  codes?: (slot: number) => readonly number[]
): Promise<TexFileFont> {
  // Reads that do not depend on each other go out together: a platform's
  // source batches them into one round trip (two for a whole virtual font:
  // this, then its raw fonts' files).
  const [tfmBytes, mapBytes, vfBytes] = await Promise.all([files.read(`${name}.tfm`), files.read("pdftex.map"), files.read(`${name}.vf`)]);
  if (!tfmBytes) throw new TexFontFileError(`${name}.tfm not found`);
  const tfm = readTfm(tfmBytes);
  const map = mapBytes ? parsedOnce(mapBytes, bytes => parsePdftexMap(decoder.decode(bytes))) : new Map<string, TexPdfMapEntry>();
  const vf = vfBytes ? readVirtualFont(vfBytes) : null;

  const rawFonts = new Map<string, Promise<RawFont>>();
  const raw = (rawName: string): Promise<RawFont> => {
    let font = rawFonts.get(rawName);
    if (!font) {
      font = loadRawFont(rawName, files, map, rawName === name ? tfm : undefined);
      rawFonts.set(rawName, font);
    }
    return font;
  };

  const outlines = new Map<number, string>();
  if (vf) {
    const references = new Map<number, { raw: RawFont; scale: number }>();
    const loaded = await Promise.all([...vf.fonts].map(async ([number, reference]) => [number, { raw: await raw(reference.name), scale: reference.scale }] as const));
    for (const [number, reference] of loaded) references.set(number, reference);
    for (const [slot, packet] of vf.chars) outlines.set(slot, virtualOutline(vf, packet, references));
  } else {
    const font = await raw(name);
    for (const slot of tfm.chars.keys()) outlines.set(slot, rawOutline(font, slot, 1, 0, 0));
  }

  const slotCodes = codes ? typewriterSlotCodes(tfm.codingScheme, codes) : (slot: number) => [slot];
  const slotOf = new Map<number, number>();
  for (const slot of tfm.chars.keys()) for (const code of slotCodes(slot)) if (!slotOf.has(code)) slotOf.set(code, slot);
  return {
    font: tfmToGeneratedTexFont(tfm, name, { codes: slotCodes, unicode: codes !== undefined }),
    outline: (code: number) => {
      const slot = slotOf.get(code);
      return slot === undefined ? "" : outlines.get(slot) ?? "";
    },
  };
}

async function loadRawFont(name: string, files: TexFontFileSource, map: ReadonlyMap<string, TexPdfMapEntry>, known?: TexTfmFont): Promise<RawFont> {
  // The map entry names the other files, so all three are read together.
  const entry = map.get(name);
  const [tfmBytes, fontBytes, encoding] = await Promise.all([
    known ? null : files.read(`${name}.tfm`),
    files.read(entry?.fontFile ?? `${name}.pfb`),
    entry?.encodingFile ? files.read(entry.encodingFile) : null,
  ]);
  const tfm = known ?? (tfmBytes ? readTfm(tfmBytes) : null);
  if (!tfm) throw new TexFontFileError(`${name}.tfm not found`);
  // Without its Type 1 font every glyph would be blank (pdfTeX would ask
  // mktexpk for bitmaps): the font cannot be drawn, and its stand-in sets it.
  if (!fontBytes) throw new TexFontFileError(`${entry?.fontFile ?? `${name}.pfb`} not found`);
  const type1 = parsedOnce(fontBytes, readType1);
  let names: (string | undefined)[] = [];
  if (encoding) {
    names = parsedOnce(encoding, bytes => parseEncodingVector(decoder.decode(bytes)));
  } else if (!entry?.encodingFile && type1.encoding !== "standard") {
    const builtin = type1.encoding;
    names = Array.from({ length: 256 }, (_, slot) => builtin.get(slot));
  }
  return { tfm, type1, names, entry };
}

/** A raw font's glyph, scaled by `scale` and placed at (x, y) points (y down) of the 10pt drawing. */
function rawOutline(font: RawFont, slot: number, scale: number, x: number, y: number): string {
  const name = font.names[slot];
  if (!name) return "";
  const glyph = type1Glyph(font.type1, name);
  if (!glyph) return "";
  const slant = font.entry?.slant ?? 0;
  const extend = font.entry?.extend ?? 1;
  return type1PathToSvg(font.type1, glyph.path, 10, [extend * scale, 0, slant * scale, scale, x, -y]);
}

function virtualOutline(
  vf: TexVirtualFont,
  packet: Parameters<typeof placeVirtualFontPacket>[1],
  references: ReadonlyMap<number, { raw: RawFont; scale: number }>
): string {
  const placements = placeVirtualFontPacket(vf, packet, (font, code) => {
    const reference = references.get(font);
    return (reference?.raw.tfm.chars.get(code)?.width ?? 0) * (reference?.scale ?? 1);
  });
  const parts: string[] = [];
  for (const placement of placements) {
    // Packet dimensions are in units of the virtual font's size; outlines are drawn at 10pt.
    const x = placement.x * 10;
    const y = placement.y * 10;
    if (placement.kind === "rule") {
      const width = placement.width * 10;
      const height = placement.height * 10;
      parts.push(`M${format(x)} ${format(y)}h${format(width)}v${format(-height)}h${format(-width)}Z`);
      continue;
    }
    const reference = references.get(placement.font);
    if (reference) parts.push(rawOutline(reference.raw, placement.code, reference.scale, x, y));
  }
  return parts.join("");
}

function format(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}
