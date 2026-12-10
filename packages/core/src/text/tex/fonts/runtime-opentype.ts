import type * as HarfBuzz from "harfbuzzjs";
import type { GeneratedTexCharMetric, GeneratedTexFont, GeneratedTexLigKern } from "./types.js";

/** harfbuzzjs, loaded by `loadRuntimeHarfBuzz` (or by a test) and passed in. */
export type RuntimeHarfBuzz = typeof HarfBuzz;

/**
 * A runtime font as it travels to workers: the metrics, and the font file from
 * which a worker draws glyph outlines when it needs them.
 */
export type RuntimeTexFontTransfer = {
  readonly font: GeneratedTexFont;
  readonly bytes: Uint8Array;
  /** Face index within a TrueType Collection (.ttc); defaults to 0. */
  readonly faceIndex?: number;
};

export type RuntimeTexFontData = RuntimeTexFontTransfer & {
  /** A glyph's SVG path at 10pt, built on first use ("" for the space and for codes the font lacks). */
  readonly outline: (code: number) => string;
};

// luaotfload numbers glyphs without a Unicode mapping from here, in glyph order.
const PRIVATE_BASE = 0xf0000;
// Pairs are measured for printable ASCII, curly quotes and dashes, and the
// ligatures, as the build-time generator does for Fira, plus within-script
// Cyrillic and Greek letter pairs when the font contains those scripts.
const PAIR_CODES = [
  ...Array.from({ length: 0x7e - 0x21 + 1 }, (_, index) => 0x21 + index),
  0x2018, 0x2019, 0x201c, 0x201d, 0x2013, 0x2014,
];
const SCRIPT_KERN_GROUPS: readonly (readonly number[])[] = [
  // Basic Cyrillic uppercase + lowercase + Ё/ё.
  [0x0401, ...Array.from({ length: 0x4f - 0x10 + 1 }, (_, index) => 0x0410 + index), 0x0451],
  // Basic Greek uppercase + lowercase.
  [...Array.from({ length: 0xa9 - 0x91 + 1 }, (_, index) => 0x0391 + index).filter(code => code !== 0x03a2),
    ...Array.from({ length: 0xc9 - 0xb1 + 1 }, (_, index) => 0x03b1 + index)],
];
// Common ligatures luaotfload applies with fontspec's default Ligatures=Common.
const LIGATURE_INPUTS = ["ff", "fi", "fl", "ffi", "ffl", "fj", "ffj", "ft", "fft", "fb", "fh", "fk", "ffb", "ffh", "ffk"];
// The font's own `liga` ligatures beyond the f-family (Lato's "ti", "tt", ...):
// every pair of ASCII letters is shaped, and each ligature found is extended
// one letter at a time, up to this many components.
const LIGATURE_LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const MAX_LIGATURE_COMPONENTS = 4;

const round = (value: number) => Number(value.toFixed(6));

/** The luaotfload code of each glyph (Unicode, else private from PRIVATE_BASE in glyph order), and the inverse. */
function glyphCodes(face: HarfBuzz.Face, font: HarfBuzz.Font): { readonly glyphToCode: Map<number, number>; readonly codeToGlyph: Map<number, number> } {
  const glyphToCode = new Map<number, number>();
  for (const unicode of face.collectUnicodes()) {
    const glyph = font.nominalGlyph(unicode);
    if (glyph === undefined) continue;
    // The lowest code point wins for a glyph mapped from several.
    if (!glyphToCode.has(glyph) || (glyphToCode.get(glyph) ?? Infinity) > unicode) glyphToCode.set(glyph, unicode);
  }
  const numGlyphs = readUint16(face.referenceTable("maxp"), 4);
  let privateIndex = 0;
  for (let glyph = 0; glyph < numGlyphs; glyph += 1) {
    if (!glyphToCode.has(glyph)) glyphToCode.set(glyph, PRIVATE_BASE + privateIndex++);
  }
  const codeToGlyph = new Map<number, number>();
  for (const [glyph, code] of glyphToCode) codeToGlyph.set(code, glyph);
  return { glyphToCode, codeToGlyph };
}

/** Outlines drawn from the font when asked for, one glyph at a time, each once. */
function lazyOutlines(font: HarfBuzz.Font, upem: number, codeToGlyph: () => ReadonlyMap<number, number>): (code: number) => string {
  const drawn = new Map<number, string>();
  return (code) => {
    const known = drawn.get(code);
    if (known !== undefined) return known;
    const glyph = code === 0x20 ? undefined : codeToGlyph().get(code);
    const path = glyph === undefined ? "" : svgPathAt10pt(font.glyphToJson(glyph), upem);
    drawn.set(code, path);
    return path;
  };
}

/** Outlines of a font file, for a worker that received the metrics and the bytes (`RuntimeTexFontTransfer`). */
export function createRuntimeOutlines(hb: RuntimeHarfBuzz, bytes: Uint8Array, faceIndex = 0): (code: number) => string {
  const face = new hb.Face(new hb.Blob(bytes), faceIndex);
  const font = new hb.Font(face);
  let codes: ReadonlyMap<number, number> | undefined;
  return lazyOutlines(font, face.upem, () => codes ??= glyphCodes(face, font).codeToGlyph);
}

/**
 * Metrics, ligature/kern program and outlines of an OpenType font, as
 * LuaLaTeX with fontspec (luaotfload node mode) sets it: widths are
 * advances, heights and depths the glyph's bounding box, the space and its
 * stretch (1/2) and shrink (1/3) luaotfload's defaults, the x-height that of
 * `x`. Ligatures resolve to the font's Unicode presentation forms where its
 * cmap has them and to luaotfload's private codes otherwise. Kerns are those
 * HarfBuzz applies with `kern` on and contextual alternates off. Outlines are
 * most of the cost and only painting needs them, so each is drawn on first use.
 */
export function buildRuntimeTexFont(hb: RuntimeHarfBuzz, bytes: Uint8Array, name: string, faceIndex = 0): RuntimeTexFontData {
  const face = new hb.Face(new hb.Blob(bytes), faceIndex);
  const font = new hb.Font(face);
  const upem = face.upem;
  const { glyphToCode, codeToGlyph } = glyphCodes(face, font);
  const codeOf = (glyph: number) => glyphToCode.get(glyph) ?? PRIVATE_BASE;

  const chars: Record<string, GeneratedTexCharMetric> = {};
  const addGlyph = (glyph: number) => {
    const code = codeOf(glyph);
    if (chars[code]) return code;
    const extents = font.glyphExtents(glyph);
    const top = extents ? extents.yBearing : 0;
    const bottom = extents ? extents.yBearing + extents.height : 0;
    chars[code] = {
      code,
      width: round(font.glyphHAdvance(glyph) / upem),
      height: round(Math.max(0, top) / upem),
      depth: round(Math.max(0, -bottom) / upem),
      italicCorrection: 0,
    };
    return code;
  };
  for (const [glyph, code] of glyphToCode) if (code < PRIVATE_BASE && code <= 0xffff) addGlyph(glyph);

  const features = [new hb.Feature("kern", 1), new hb.Feature("liga", 1), new hb.Feature("calt", 0), new hb.Feature("clig", 0)];
  const shape = (codes: number[]) => {
    const buffer = new hb.Buffer();
    buffer.addCodePoints(codes);
    buffer.guessSegmentProperties();
    hb.shape(font, buffer, features);
    return buffer.getGlyphInfosAndPositions();
  };

  const ligKerns: GeneratedTexLigKern[] = [];
  // Ligatures, longest components resolved through shorter ones (ff then ffi).
  const ligatureOf = new Map<string, number>();
  const tried = new Set<string>();
  const tryLigature = (input: string): boolean => {
    if (tried.has(input)) return ligatureOf.has(input);
    tried.add(input);
    const codes = [...input].map(char => char.codePointAt(0) ?? 0);
    if (codes.some(code => font.nominalGlyph(code) === undefined)) return false;
    const shaped = shape(codes);
    if (shaped.length !== 1) return false;
    const ligature = shaped[0];
    if (!ligature) return false;
    const prefix = input.slice(0, -1);
    const left = prefix.length === 1 ? prefix.codePointAt(0) : ligatureOf.get(prefix);
    if (left === undefined) return false;
    const code = addGlyph(ligature.codepoint);
    ligKerns.push(["lig", left, codes.at(-1) ?? 0, code]);
    ligatureOf.set(input, code);
    return true;
  };
  // Shorter ligatures first, so longer ones resolve through them (ff then ffi).
  const byLength = (length: number) => LIGATURE_INPUTS.filter(input => input.length === length);
  for (const input of byLength(2)) tryLigature(input);
  for (const first of LIGATURE_LETTERS) for (const second of LIGATURE_LETTERS) tryLigature(first + second);
  let frontier = [...ligatureOf.keys()];
  for (let length = 3; length <= MAX_LIGATURE_COMPONENTS && frontier.length > 0; length += 1) {
    for (const input of byLength(length)) tryLigature(input);
    frontier = frontier.flatMap(base => LIGATURE_LETTERS.filter(letter => tryLigature(base + letter)).map(letter => base + letter));
    frontier.push(...byLength(length).filter(input => ligatureOf.has(input) && !frontier.includes(input)));
  }

  // Pair kerns among the measured codes, and between them and ligatures.
  // Skip pair probing entirely when the font has neither GPOS nor kern table.
  const hasKernTables = Boolean(face.referenceTable("GPOS") ?? face.referenceTable("kern"));
  const present = PAIR_CODES.filter(code => font.nominalGlyph(code) !== undefined);
  const advance = (code: number) => font.glyphHAdvance(font.nominalGlyph(code) ?? 0);
  if (hasKernTables) {
    for (const left of present) {
      // TeX puts a discretionary after the hyphen character, so it never kerns
      // with what follows it.
      if (left === 0x2d) continue;
      for (const right of present) {
        const shaped = shape([left, right]);
        if (shaped.length !== 2) continue;
        const kern = (shaped[0]?.xAdvance ?? 0) - advance(left);
        if (kern !== 0) ligKerns.push(["kern", left, right, round(kern / upem)]);
      }
    }
    // Within-script Cyrillic and Greek pair kerns when present in the font.
    for (const group of SCRIPT_KERN_GROUPS) {
      const scriptPresent = group.filter(code => font.nominalGlyph(code) !== undefined);
      if (scriptPresent.length < 2) continue;
      for (const left of scriptPresent) {
        for (const right of scriptPresent) {
          const shaped = shape([left, right]);
          if (shaped.length !== 2) continue;
          const kern = (shaped[0]?.xAdvance ?? 0) - advance(left);
          if (kern !== 0) ligKerns.push(["kern", left, right, round(kern / upem)]);
        }
      }
    }
    // Kerns against the space glyph: luaotfload applies them to the adjacent
    // interword glue (its spacekern feature); see the text layer's space items.
    if (font.nominalGlyph(0x20) !== undefined) {
      for (const code of present) {
        const before = shape([code, 0x20]);
        const left = (before[0]?.xAdvance ?? 0) - advance(code);
        if (before.length === 2 && left !== 0 && code !== 0x2d) ligKerns.push(["kern", code, 0x20, round(left / upem)]);
        const after = shape([0x20, code]);
        const right = (after[0]?.xAdvance ?? 0) - advance(0x20);
        if (after.length === 2 && right !== 0) ligKerns.push(["kern", 0x20, code, round(right / upem)]);
      }
    }
    for (const [input, ligature] of ligatureOf) {
      const components = [...input].map(char => char.codePointAt(0) ?? 0);
      const ligatureAdvance = chars[ligature]?.width ?? 0;
      for (const right of present) {
        const shaped = shape([...components, right]);
        if (shaped.length !== 2 || codeOf(shaped[0]?.codepoint ?? -1) !== ligature) continue;
        const kern = (shaped[0]?.xAdvance ?? 0) / upem - ligatureAdvance;
        if (Math.abs(kern) > 1e-9) ligKerns.push(["kern", ligature, right, round(kern)]);
      }
      for (const left of present) {
        if (left === 0x2d) continue;
        const shaped = shape([left, ...components]);
        if (shaped.length !== 2 || codeOf(shaped[1]?.codepoint ?? -1) !== ligature) continue;
        const kern = (shaped[0]?.xAdvance ?? 0) - advance(left);
        if (kern !== 0) ligKerns.push(["kern", left, ligature, round(kern / upem)]);
      }
    }
  }

  const space = (font.nominalGlyph(0x20) === undefined ? upem / 4 : advance(0x20)) / upem;
  const xGlyph = font.nominalGlyph(0x78);
  const xExtents = xGlyph === undefined ? undefined : font.glyphExtents(xGlyph);
  const italicAngle = readFixed(face.referenceTable("post"), 4);
  return {
    font: {
      family: name,
      codingScheme: "Unicode OpenType",
      ligKernEncoding: "unicode",
      checksum: "",
      designSize: 10,
      source: { kind: "opentype", name },
      fontdimen: {
        // The generated table stores slant divided by the 10pt design size.
        slant: round(Math.tan((-italicAngle * Math.PI) / 180) / 10),
        space: round(space),
        stretch: round(space / 2),
        shrink: round(space / 3),
        xheight: round((xExtents ? xExtents.yBearing : upem / 2) / upem),
        quad: 1,
        extraspace: round(space / 3),
      },
      chars,
      ligKerns,
    },
    bytes,
    ...(faceIndex !== 0 ? { faceIndex } : {}),
    outline: lazyOutlines(font, upem, () => codeToGlyph),
  };
}

function svgPathAt10pt(commands: readonly { type: string; values: readonly number[] }[], upem: number): string {
  const scale = 10 / upem;
  const number = (value: number) => {
    // Four decimals are exact for 1000- and 2000-unit fonts, and within
    // 0.00005pt at 10pt otherwise.
    const text = value.toFixed(4).replace(/\.?0+$/u, "");
    return text === "-0" || text === "" ? "0" : text;
  };
  return commands.map(command => {
    const values = command.values.map((value, index) => number(index % 2 === 0 ? value * scale : -value * scale));
    return `${command.type}${values.join(" ")}`;
  }).join("");
}

function readUint16(table: Uint8Array | undefined, offset: number): number {
  if (!table || table.length < offset + 2) return 0;
  return ((table[offset] ?? 0) << 8) | (table[offset + 1] ?? 0);
}

function readFixed(table: Uint8Array | undefined, offset: number): number {
  if (!table || table.length < offset + 4) return 0;
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  return view.getInt32(offset) / 65536;
}

let harfbuzz: Promise<RuntimeHarfBuzz> | null = null;
let harfbuzzLoader: (() => Promise<RuntimeHarfBuzz>) | null = null;

/**
 * The host supplies harfbuzzjs (`() => import("harfbuzzjs")`, plus whatever
 * its bundler needs to start the WebAssembly): the core package root stays
 * free of it, so browser bundles of core do not pull in its Node branch.
 */
export function setRuntimeHarfBuzzLoader(loader: (() => Promise<RuntimeHarfBuzz>) | null): void {
  harfbuzzLoader = loader;
  harfbuzz = null;
}

/** harfbuzzjs through the host's loader, on first use; rejects until a loader is registered. */
export function loadRuntimeHarfBuzz(): Promise<RuntimeHarfBuzz> {
  if (!harfbuzzLoader) return Promise.reject(new Error("No harfbuzz loader is registered (setRuntimeHarfBuzzLoader)."));
  const loading = harfbuzz ?? harfbuzzLoader();
  harfbuzz = loading;
  loading.catch(() => { if (harfbuzz === loading) harfbuzz = null; });
  return loading;
}
