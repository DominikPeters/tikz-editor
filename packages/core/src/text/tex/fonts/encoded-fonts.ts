import {
  ENCODED_TEX_FONT_BEAMER_SHAPES,
  ENCODED_TEX_FONT_FACES,
  ENCODED_TEX_FONT_FAMILY_LOADERS,
  ENCODED_TEX_FONT_OUTLINE_LOADERS,
  ENCODED_TEX_FONT_SHAPES,
  type EncodedTexFontEncoding,
} from "./data/encoded/index.generated.js";
import { parseEncodedTexFontFamily, unpackEncodedTexFont, type EncodedTexFontFamily } from "./encoded-data.js";
import { parseGeneratedTexGlyphOutlines } from "./generated-data.js";
import { registerTexFontDataProvider, trackTexFontDataLoad, type TexGlyphOutlineSource } from "./glyph-outlines.js";
import { withTexAccents } from "./tex-files/accents.js";
import { texEncodingSlotCodes } from "./tex-files/encodings.js";
import type { GeneratedTexFont, TexGlyphOutlines } from "./types.js";

export type { EncodedTexFontEncoding };

/**
 * The T1 and T2A text fonts (EC and LH, as cm-super draws them) that LaTeX
 * selects under \usepackage[T1]{fontenc} or [T2A]. Their metrics and
 * outlines are modules of their own, loaded the first time a document asks
 * for a face; until then the face's Latin Modern counterpart stands in, and
 * `withTexGlyphOutlines` renders again once the face has loaded.
 */
const families = new Map<string, EncodedTexFontFamily>();
/** Each family's boundary character: the code of its encoding's slot 23, the compound word mark. */
const boundaryChars = new Map<string, number>();
/** Every EC and LH TFM declares slot 23 as its BOUNDARYCHAR. */
const ENCODED_TEX_FONT_BOUNDARY_SLOT = 23;
const fonts = new Map<string, GeneratedTexFont>();
/** Families a render asked for before they had loaded: it used a stand-in. */
const missed = new Set<string>();
const outlineModules = new Map<string, Promise<TexGlyphOutlines>>();

/** An EC (T1) or LH (T2A) face name, such as `ecss1095` or `lass1095`. */
export type EncodedTexFontId = `ec${string}` | `la${string}`;

export function isEncodedTexFontId(id: string): id is EncodedTexFontId {
  return Object.hasOwn(ENCODED_TEX_FONT_FACES, id);
}

/** The face's metrics, once its family has loaded. */
export function encodedTexFont(id: string): GeneratedTexFont | undefined {
  const known = fonts.get(id);
  if (known) return known;
  const face = Object.hasOwn(ENCODED_TEX_FONT_FACES, id) ? ENCODED_TEX_FONT_FACES[id] : undefined;
  const family = face ? families.get(face[1]) : undefined;
  if (!family) return undefined;
  const unpacked = unpackEncodedTexFont(family, id, face && boundaryChars.get(face[1]));
  if (!unpacked) return undefined;
  const plain = withDotlessJ(unpacked);
  plainFonts.set(id, plain);
  // The accented letters the encoding lacks (ā, ė, ų): \accent constructions.
  const codes = face ? slotCodes.get(face[1]) : undefined;
  const font = codes ? withTexAccents({ font: plain, outline: () => "" }, codes, "T1").font : plain;
  fonts.set(id, font);
  return font;
}

/** Each face's metrics without the \accent constructions, which its outlines compose from its glyphs. */
const plainFonts = new Map<string, GeneratedTexFont>();
/** Each family's encoding's slot codes, for its accents. */
const slotCodes = new Map<string, (slot: number) => readonly number[]>();

/** \j's dotless j, ȷ, is slot 26 of T1 and T2A, which no Unicode character selected when the tables were probed. */
const DOTLESS_J = 0x237;
const DOTLESS_J_SLOTS = [0xf001a, 0xf011a];

function withDotlessJ(font: GeneratedTexFont): GeneratedTexFont {
  const slot = DOTLESS_J_SLOTS.find(code => Object.hasOwn(font.chars, String(code)));
  const metric = slot === undefined ? undefined : font.chars[String(slot)];
  if (!metric || Object.hasOwn(font.chars, String(DOTLESS_J))) return font;
  return { ...font, chars: { ...font.chars, [String(DOTLESS_J)]: { ...metric, code: DOTLESS_J } } };
}

function loadFamily(module: string): Promise<void> {
  if (families.has(module)) return Promise.resolve();
  const loader = Object.hasOwn(ENCODED_TEX_FONT_FAMILY_LOADERS, module) ? ENCODED_TEX_FONT_FAMILY_LOADERS[module] : undefined;
  if (!loader) return Promise.resolve();
  const encoding = Object.values(ENCODED_TEX_FONT_FACES).find(face => face[1] === module)?.[0];
  const boundary = encoding ? texEncodingSlotCodes(encoding).then(codes => {
    slotCodes.set(module, codes);
    return codes(ENCODED_TEX_FONT_BOUNDARY_SLOT)[0];
  }) : null;
  return trackTexFontDataLoad(`encoded:${module}`, Promise.all([loader(), boundary]).then(([loaded, boundaryChar]) => {
    if (typeof boundaryChar === "number") boundaryChars.set(module, boundaryChar);
    families.set(module, parseEncodedTexFontFamily(loaded.default));
  }), () => missed.has(module));
}

/**
 * A render needs the face now and lays its text out in the stand-in
 * (`encodedTexFontStandIn`) meanwhile; once the face has loaded, renders
 * are stale and `withTexGlyphOutlines` renders again.
 */
export function requestEncodedTexFont(id: string): void {
  const face = Object.hasOwn(ENCODED_TEX_FONT_FACES, id) ? ENCODED_TEX_FONT_FACES[id] : undefined;
  if (!face || families.has(face[1])) return;
  missed.add(face[1]);
  void loadFamily(face[1]);
}

/** The metrics of an encoding's faces of one NFSS family (all shapes and sizes). */
export function loadEncodedTexFontFamily(encoding: EncodedTexFontEncoding, family: "cmr" | "cmss" | "cmtt"): Promise<void> {
  return loadFamily(`${encoding.toLowerCase()}-${family}`);
}

/** Every family, for Node (scripts and tests), where modules are local files. */
export function loadAllEncodedTexFonts(): Promise<void> {
  return Promise.all(Object.keys(ENCODED_TEX_FONT_FAMILY_LOADERS).map(loadFamily)).then(() => {});
}

/**
 * The Latin Modern face that stands in while an encoded face loads (or if
 * it fails to): its glyphs are Latin only, so Cyrillic is left out of that
 * first render.
 */
export function encodedTexFontStandIn(id: string): string {
  const shape = id.slice(2, 4);
  if (["ss", "si", "sx", "so"].includes(shape)) {
    const bold = shape === "sx" || shape === "so";
    const oblique = shape === "si" || shape === "so";
    return `lmsans10-${bold ? oblique ? "boldoblique" : "bold" : oblique ? "oblique" : "regular"}`;
  }
  if (["tt", "st", "it", "tc"].includes(shape)) return shape === "it" ? "lmmono10-italic" : "lmmono10-regular";
  if (shape === "bx" || shape === "xc") return "lmroman10-bold";
  if (shape === "bi") return "lmroman10-bolditalic";
  if (shape === "bl") return "lmromanslant10-bold";
  if (shape === "ti") return "lmroman10-italic";
  if (shape === "sl") return "lmromanslant10-regular";
  if (shape === "cc") return "lmromancaps10-regular";
  return "lmroman10-regular";
}

export type EncodedTexFontSeries = "m" | "b" | "bx";
export type EncodedTexFontShape = "n" | "it" | "sl" | "sc";

/**
 * The face pdfLaTeX loads for an NFSS font: its table of sizes, and for a
 * size the table lacks the nearest size it has (as NFSS substitutes, with a
 * "Size substitution" warning). `documentClass` "beamer" takes the shapes
 * beamerbasefont.sty declares itself (T1/cmss: ecss0600 at 6pt, where the
 * standard classes load ecss0800).
 */
export function encodedTexFontFace(
  encoding: EncodedTexFontEncoding,
  family: "cmr" | "cmss" | "cmtt",
  series: EncodedTexFontSeries,
  shape: EncodedTexFontShape,
  atPt: number,
  documentClass: "standard" | "beamer" = "standard"
): EncodedTexFontId | undefined {
  return encodedTexFontFaceAt(encoding, family, series, shape, atPt, documentClass)?.id;
}

/**
 * The face (above) and the size NFSS loads it at: a size between the
 * table's sizes, which the .fd files declare one by one, is the nearest
 * declared one (11pt is ecrm1095 at 10.95pt, 30pt ecrm2986 at 29.86pt);
 * beyond the table's last size, the size asked for.
 */
export function encodedTexFontFaceAt(
  encoding: EncodedTexFontEncoding,
  family: "cmr" | "cmss" | "cmtt",
  series: EncodedTexFontSeries,
  shape: EncodedTexFontShape,
  atPt: number,
  documentClass: "standard" | "beamer" = "standard"
): { readonly id: EncodedTexFontId; readonly atPt: number } | undefined {
  const key = `${encoding}/${family}/${series}/${shape}`;
  const sizes = documentClass === "beamer" && Object.hasOwn(ENCODED_TEX_FONT_BEAMER_SHAPES, key)
    ? ENCODED_TEX_FONT_BEAMER_SHAPES[key]
    : Object.hasOwn(ENCODED_TEX_FONT_SHAPES, key) ? ENCODED_TEX_FONT_SHAPES[key] : undefined;
  let best: readonly [number, string] | undefined;
  for (const entry of sizes ?? []) {
    if (!best || Math.abs(entry[0] - atPt) < Math.abs(best[0] - atPt)) best = entry;
  }
  const face = best?.[1];
  if (face === undefined || !isEncodedTexFontId(face) || !best) return undefined;
  const inside = (sizes ?? []).some(([size]) => size <= atPt) && (sizes ?? []).some(([size]) => size >= atPt);
  return { id: face, atPt: inside ? best[0] : atPt };
}

function outlineModule(master: string): Promise<TexGlyphOutlines> | undefined {
  let module = outlineModules.get(master);
  if (!module) {
    const loader = Object.hasOwn(ENCODED_TEX_FONT_OUTLINE_LOADERS, master) ? ENCODED_TEX_FONT_OUTLINE_LOADERS[master] : undefined;
    if (!loader) return undefined;
    module = loader().then(loaded => parseGeneratedTexGlyphOutlines(loaded.default));
    // A failed load is retried by a later render.
    module.catch(() => { outlineModules.delete(master); });
    outlineModules.set(master, module);
  }
  return module;
}

/**
 * A face's outlines: its master's 10pt glyphs, each scaled horizontally to
 * the face's advance width, vertically by the face's x-height, and slanted
 * by the slant the face has beyond its master's.
 */
function outlineLoader(id: string): (() => Promise<TexGlyphOutlineSource>) | undefined {
  const face = Object.hasOwn(ENCODED_TEX_FONT_FACES, id) ? ENCODED_TEX_FONT_FACES[id] : undefined;
  if (!face) return undefined;
  const [encoding, module, master, masterFace] = face;
  const masterFamily = ENCODED_TEX_FONT_FACES[masterFace]?.[1] ?? module;
  return async () => {
    const outlines = outlineModule(master);
    if (!outlines) return {};
    const [glyphs] = await Promise.all([outlines, loadFamily(module), loadFamily(masterFamily)]);
    const font = encodedTexFont(id);
    const reference = encodedTexFont(masterFace);
    if (!font || !reference) return {};
    const scaleY = reference.fontdimen.xheight > 0 ? font.fontdimen.xheight / reference.fontdimen.xheight : 1;
    const skew = font.fontdimen.slant - reference.fontdimen.slant;
    const drawn = new Map<number, string>();
    const plain = (code: number): string => {
      const known = drawn.get(code);
      if (known !== undefined) return known;
      const own = code === DOTLESS_J ? DOTLESS_J_SLOTS.find(slot => glyphs[String(slot)] !== undefined || glyphs[`${encoding}:${slot}`] !== undefined) ?? code : code;
      const source = glyphs[`${encoding}:${own}`] ?? glyphs[String(own)] ?? "";
      const width = font.chars[String(code)]?.width ?? 0;
      const referenceWidth = reference.chars[String(code)]?.width ?? 0;
      const scaleX = width > 0 && referenceWidth > 0 ? width / referenceWidth : scaleY;
      const path = source && (scaleX !== 1 || scaleY !== 1 || skew !== 0)
        ? transformTexGlyphPath(source, scaleX, scaleY, skew)
        : source;
      drawn.set(code, path);
      return path;
    };
    const plainFont = plainFonts.get(id);
    const codes = slotCodes.get(module);
    if (!plainFont || !codes) return plain;
    const accented = withTexAccents({ font: plainFont, outline: plain }, codes, "T1");
    return (code: number) => accented.outline(code);
  };
}

registerTexFontDataProvider({
  fontIds: () => Object.keys(ENCODED_TEX_FONT_FACES),
  outlineLoader,
  preloadAll: loadAllEncodedTexFonts,
});

const PATH_TOKEN = /[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?/gu;
const PARAMETERS: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, Z: 0 };

function formatCoordinate(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/**
 * Applies the linear map (x, y) -> (scaleX x - skew scaleY y, scaleY y) to an
 * SVG path at the glyph origin. Having no translation, the map applies to
 * absolute and relative coordinates alike; horizontal and vertical lines
 * become general ones where the slant makes them so.
 */
export function transformTexGlyphPath(path: string, scaleX: number, scaleY: number, skew: number): string {
  const tokens = path.match(PATH_TOKEN) ?? [];
  const out: string[] = [];
  let index = 0;
  let command = "";
  // The current point in the source's coordinates, for absolute H and V.
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  const map = (px: number, py: number): string => `${formatCoordinate(scaleX * px - skew * scaleY * py)} ${formatCoordinate(scaleY * py)}`;
  const isCommand = (token: string | undefined) => token !== undefined && /^[a-zA-Z]$/u.test(token);
  while (index < tokens.length) {
    if (isCommand(tokens[index])) command = tokens[index++] ?? "";
    const upper = command.toUpperCase();
    const relative = command !== upper;
    const count = PARAMETERS[upper];
    if (count === undefined) return path;
    if (count === 0) {
      out.push(command);
      x = startX;
      y = startY;
      continue;
    }
    const values: number[] = [];
    for (let parameter = 0; parameter < count; parameter++) values.push(Number(tokens[index++]));
    if (values.some(Number.isNaN)) return path;
    if (upper === "H" || upper === "V") {
      // The end point of the line, as (dx, dy) or as an absolute point.
      const value = values[0] ?? 0;
      const [dx, dy] = upper === "H"
        ? relative ? [value, 0] : [value - x, 0]
        : relative ? [0, value] : [0, value - y];
      x += dx;
      y += dy;
      if (skew === 0) out.push(upper === "H" ? `h${formatCoordinate(scaleX * dx)}` : `v${formatCoordinate(scaleY * dy)}`);
      else out.push(`l${map(dx, dy)}`);
      continue;
    }
    const pairs: string[] = [];
    for (let parameter = 0; parameter < count; parameter += 2) pairs.push(map(values[parameter] ?? 0, values[parameter + 1] ?? 0));
    out.push(`${command}${pairs.join(" ")}`);
    const endX = values[count - 2] ?? 0;
    const endY = values[count - 1] ?? 0;
    x = relative ? x + endX : endX;
    y = relative ? y + endY : endY;
    if (upper === "M") {
      startX = x;
      startY = y;
      // Further pairs after a moveto are linetos.
      command = relative ? "l" : "L";
    }
  }
  return out.join("");
}
