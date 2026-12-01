import type { GeneratedTexCharMetric, GeneratedTexFont, GeneratedTexFontDimensions, GeneratedTexLigKern } from "./types.js";

/**
 * The T1 or T2A faces of one family (all sizes and shapes), packed as a TFM
 * packs a font: each face has small tables of the distinct widths, heights,
 * depths, italic corrections and kerns it uses, and indices into them for
 * each character and kern pair (-1: the face has none). Characters, kern
 * pairs and ligatures are listed once for the family, and index arrays once
 * in a pool, since the sizes of one design mostly share them. Values are TFM
 * fix_words (2^-20 of the design size). Made by
 * scripts/generate-tex-encoded-font-data.mjs.
 */
export interface EncodedTexFontFamily {
  /** Unicode code points (private-use for slots without a character). */
  readonly codes: readonly number[];
  readonly pairs: readonly (readonly [number, number])[];
  /** [left, right, ligature] */
  readonly ligatures: readonly (readonly [number, number, number])[];
  readonly indices: readonly (readonly number[])[];
  readonly faces: Readonly<Record<string, EncodedTexFontFace>>;
}

export interface EncodedTexFontFace {
  readonly designSize: number;
  readonly fontdimen: Readonly<Record<string, number>>;
  readonly width: readonly number[];
  readonly height: readonly number[];
  readonly depth: readonly number[];
  readonly italic: readonly number[];
  readonly kern: readonly number[];
  /** Pool entries: width, height, depth and italic indices by character, kern indices by pair, and a 0/1 mask of the family's ligatures. */
  readonly index: readonly [number, number, number, number, number, number];
}

const FIX_WORD = 2 ** 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isIntegerArray(value: unknown, length?: number): value is number[] {
  return Array.isArray(value) && (length === undefined || value.length === length) && value.every(Number.isInteger);
}

function isTuples(value: unknown, size: number): boolean {
  return Array.isArray(value) && value.every(entry => isIntegerArray(entry, size));
}

/** Validate a family module's data once, when it loads. */
export function parseEncodedTexFontFamily(serialized: string): EncodedTexFontFamily {
  const value: unknown = JSON.parse(serialized);
  if (!isRecord(value) || !isIntegerArray(value.codes) || !Array.isArray(value.pairs) || !isTuples(value.pairs, 2) ||
      !Array.isArray(value.ligatures) || !isTuples(value.ligatures, 3) ||
      !Array.isArray(value.indices) || !value.indices.every(entry => isIntegerArray(entry)) || !isRecord(value.faces)) {
    throw new Error("Invalid encoded TeX font family.");
  }
  const codes = value.codes.length;
  const lengths = [codes, codes, codes, codes, value.pairs.length, value.ligatures.length];
  const pool: readonly unknown[] = value.indices;
  for (const face of Object.values(value.faces)) {
    if (!isRecord(face) || typeof face.designSize !== "number" || !isRecord(face.fontdimen) ||
        !Object.values(face.fontdimen).every(Number.isInteger) ||
        !["width", "height", "depth", "italic", "kern"].every(key => isIntegerArray(face[key])) ||
        !isIntegerArray(face.index, 6) ||
        !face.index.every((entry, position) => isIntegerArray(pool[entry], lengths[position]))) {
      throw new Error("Invalid encoded TeX font family.");
    }
  }
  // Validated above: every field has the shape the interface describes.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
  return value as unknown as EncodedTexFontFamily;
}

/**
 * One face of a family as the shaper reads fonts: metrics in design-size
 * units, keyed by code point. `boundaryChar` is the code of the TFMs'
 * boundary character (slot 23 in every EC and LH font).
 */
export function unpackEncodedTexFont(family: EncodedTexFontFamily, face: string, boundaryChar?: number): GeneratedTexFont | undefined {
  const data = family.faces[face];
  if (!data) return undefined;
  const [widths, heights, depths, italics, kerns, ligatureMask] = data.index.map(entry => family.indices[entry] ?? []);
  const value = (table: readonly number[], position: number | undefined): number | undefined => {
    const fixWord = position === undefined || position < 0 ? undefined : table[position];
    return fixWord === undefined || fixWord === 0 ? undefined : fixWord / FIX_WORD;
  };
  const chars: Record<string, GeneratedTexCharMetric> = {};
  family.codes.forEach((code, position) => {
    const widthPosition = widths?.[position];
    if (widthPosition === undefined || widthPosition < 0) return;
    const width = value(data.width, widthPosition);
    const height = value(data.height, heights?.[position]);
    const depth = value(data.depth, depths?.[position]);
    const italicCorrection = value(data.italic, italics?.[position]);
    chars[String(code)] = {
      code,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(depth !== undefined ? { depth } : {}),
      ...(italicCorrection !== undefined ? { italicCorrection } : {}),
    };
  });
  const ligKerns: GeneratedTexLigKern[] = [];
  family.ligatures.forEach(([left, right, out], position) => {
    if (ligatureMask?.[position] === 1) ligKerns.push(["lig", left, right, out]);
  });
  family.pairs.forEach(([left, right], position) => {
    const kern = kerns?.[position];
    if (kern === undefined || kern < 0) return;
    ligKerns.push(["kern", left, right, (data.kern[kern] ?? 0) / FIX_WORD]);
  });
  const dimension = (name: string): number => (data.fontdimen[name] ?? 0) / FIX_WORD;
  const fontdimen: GeneratedTexFontDimensions = {
    ...Object.fromEntries(Object.keys(data.fontdimen).map(name => [name, dimension(name)])),
    slant: dimension("slant"),
    space: dimension("space"),
    stretch: dimension("stretch"),
    shrink: dimension("shrink"),
    xheight: dimension("xheight"),
    quad: dimension("quad"),
  };
  return {
    family: face,
    codingScheme: "",
    checksum: "",
    designSize: data.designSize,
    source: { kind: "tfm", name: face },
    fontdimen,
    chars,
    ligKerns,
    ligKernEncoding: "unicode",
    ...(boundaryChar !== undefined ? { boundaryChar } : {}),
  };
}
