import type { GeneratedTexCharMetric, GeneratedTexFont, GeneratedTexFontDimensions, GeneratedTexLigKern } from "../types.js";

/**
 * A TeX font metric file (TFM), read as TeX reads it (tex.web §539-§576):
 * the character dimensions, the lig/kern program and the parameters. Values
 * are fix_words: units of the design size, 2^-20 exact.
 */
export interface TexTfmFont {
  /** In points. */
  readonly designSize: number;
  readonly checksum: number;
  readonly codingScheme: string;
  readonly family: string;
  /** slant, space, stretch, shrink, xheight, quad, extraspace, then the font's own (math fonts have more). */
  readonly params: readonly number[];
  readonly chars: ReadonlyMap<number, TexTfmChar>;
  /** The lig/kern program's effect on each pair, as TeX's main loop applies it (first instruction wins). */
  readonly ligKerns: readonly TexTfmLigKern[];
  /** The character a word's right edge counts as for the program, if the font has one (TeX's bchar). */
  readonly boundaryChar?: number;
}

export interface TexTfmChar {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly italicCorrection: number;
  readonly nextLarger?: number;
  readonly extensible?: { readonly top: number; readonly mid: number; readonly bot: number; readonly rep: number };
}

export type TexTfmLigKern =
  | { readonly kind: "kern"; readonly left: number; readonly right: number; readonly kern: number }
  /**
   * `op` is TeX's ligature type: 0 =:, 1 =:|, 2 |=:, 3 |=:|, 5 =:|>, 6 |=:>,
   * 7 |=:|>, 11 |=:|>>; 0 is the plain ligature that replaces both.
   */
  | { readonly kind: "lig"; readonly left: number; readonly right: number; readonly ligature: number; readonly op: number };

const FIX_WORD = 2 ** 20;

/** Thrown for a file that is not a well-formed TFM. */
export class TexFontFileError extends Error {}

export function readTfm(bytes: Uint8Array): TexTfmFont {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const half = (index: number) => view.getUint16(index * 2);
  if (bytes.byteLength < 24) throw new TexFontFileError("TFM file too short");
  const lf = half(0), lh = half(1), bc = half(2), ec = half(3), nw = half(4), nh = half(5);
  const nd = half(6), ni = half(7), nl = half(8), nk = half(9), ne = half(10), np = half(11);
  if (lf * 4 > bytes.byteLength || lf !== 6 + lh + (ec - bc + 1) + nw + nh + nd + ni + nl + nk + ne + np ||
      lh < 2 || bc > ec + 1 || ec > 255 || nw === 0 || nh === 0 || nd === 0 || ni === 0) {
    throw new TexFontFileError("TFM header is inconsistent");
  }
  const word = (index: number) => view.getUint32(index * 4);
  const fixWord = (index: number) => view.getInt32(index * 4) / FIX_WORD;
  const headerStart = 6;
  const charStart = headerStart + lh;
  const widthStart = charStart + (ec - bc + 1);
  const heightStart = widthStart + nw;
  const depthStart = heightStart + nh;
  const italicStart = depthStart + nd;
  const ligStart = italicStart + ni;
  const kernStart = ligStart + nl;
  const extenStart = kernStart + nk;
  const paramStart = extenStart + ne;

  const bcplString = (startWord: number, maxBytes: number): string => {
    if (lh * 4 < (startWord - headerStart) * 4 + 1) return "";
    const offset = startWord * 4;
    const length = Math.min(bytes[offset] ?? 0, maxBytes - 1);
    return String.fromCharCode(...bytes.subarray(offset + 1, offset + 1 + length));
  };
  const designSize = fixWord(headerStart + 1);

  const chars = new Map<number, TexTfmChar>();
  const ligTags = new Map<number, number>();
  for (let code = bc; code <= ec; code++) {
    const info = word(charStart + code - bc);
    const widthIndex = info >>> 24;
    if (widthIndex === 0) continue;
    const heightIndex = (info >>> 20) & 0xf;
    const depthIndex = (info >>> 16) & 0xf;
    const italicIndex = (info >>> 10) & 0x3f;
    const tag = (info >>> 8) & 0x3;
    const remainder = info & 0xff;
    const char: { -readonly [K in keyof TexTfmChar]: TexTfmChar[K] } = {
      width: fixWord(widthStart + widthIndex),
      height: fixWord(heightStart + heightIndex),
      depth: fixWord(depthStart + depthIndex),
      italicCorrection: fixWord(italicStart + italicIndex),
    };
    if (tag === 1) ligTags.set(code, remainder);
    if (tag === 2) char.nextLarger = remainder;
    if (tag === 3) {
      const recipe = word(extenStart + remainder);
      char.extensible = { top: recipe >>> 24, mid: (recipe >>> 16) & 0xff, bot: (recipe >>> 8) & 0xff, rep: recipe & 0xff };
    }
    chars.set(code, char);
  }

  // tex.web §545: an instruction is skip, next char, op, remainder. A first
  // instruction with skip > 128 redirects to 256 op + remainder; skip >= 128
  // ends a program; otherwise skip instructions are passed over.
  const instruction = (index: number) => {
    const value = word(ligStart + index);
    return { skip: value >>> 24, next: (value >>> 16) & 0xff, op: (value >>> 8) & 0xff, remainder: value & 0xff };
  };
  const first = nl > 0 ? instruction(0) : null;
  const boundaryChar = first?.skip === 255 ? first.next : undefined;
  const ligKerns: TexTfmLigKern[] = [];
  for (const [left, start] of [...ligTags].sort((a, b) => a[0] - b[0])) {
    let index = start;
    let current = instruction(index);
    if (current.skip > 128) {
      index = 256 * current.op + current.remainder;
      current = instruction(index);
    }
    const seen = new Set<number>();
    for (;;) {
      if (current.skip <= 128 && !seen.has(current.next)) {
        seen.add(current.next);
        if (current.op >= 128) {
          ligKerns.push({ kind: "kern", left, right: current.next, kern: fixWord(kernStart + 256 * (current.op - 128) + current.remainder) });
        } else {
          ligKerns.push({ kind: "lig", left, right: current.next, ligature: current.remainder, op: current.op });
        }
      }
      if (current.skip >= 128) break;
      index += current.skip + 1;
      if (index >= nl) throw new TexFontFileError("TFM lig/kern program runs past its table");
      current = instruction(index);
    }
  }

  const params: number[] = [];
  for (let index = 1; index <= np; index++) {
    // Parameter 1, the slant, is a pure number; the rest are in design-size units.
    params.push(fixWord(paramStart + index - 1));
  }
  return {
    designSize,
    checksum: word(headerStart),
    codingScheme: bcplString(headerStart + 2, 40),
    family: bcplString(headerStart + 12, 20),
    params,
    chars,
    ligKerns,
    ...(boundaryChar !== undefined ? { boundaryChar } : {}),
  };
}

/**
 * A TFM as the shaper reads fonts: keyed by the character's code, or by the
 * code points `codes` gives each slot (the first is the slot's own).
 */
export function tfmToGeneratedTexFont(
  tfm: TexTfmFont,
  name: string,
  options: {
    readonly codes?: (slot: number) => readonly number[];
    /** The codes are Unicode code points, not OT1 slots (see GeneratedTexFont.ligKernEncoding). */
    readonly unicode?: boolean;
  } = {}
): GeneratedTexFont {
  const codes = options.codes ?? ((slot: number) => [slot]);
  const chars: Record<string, GeneratedTexCharMetric> = {};
  for (const [slot, char] of tfm.chars) {
    for (const code of codes(slot)) {
      chars[String(code)] = {
        code,
        ...(char.width !== 0 ? { width: char.width } : {}),
        ...(char.height !== 0 ? { height: char.height } : {}),
        ...(char.depth !== 0 ? { depth: char.depth } : {}),
        ...(char.italicCorrection !== 0 ? { italicCorrection: char.italicCorrection } : {}),
        ...(char.nextLarger !== undefined ? { nextLarger: char.nextLarger } : {}),
        // A recipe's top, middle and bottom are absent when 0; its repeater is always there.
        ...(char.extensible ? { varchar: Object.fromEntries(Object.entries(char.extensible).filter(([part, value]) => part === "rep" || value !== 0)) } : {}),
      };
    }
  }
  const ligKerns: GeneratedTexLigKern[] = [];
  for (const rule of tfm.ligKerns) {
    // The shaper applies plain ligatures (=:); the boundary forms keep a
    // character and only TeX's main loop has the state for them.
    if (rule.kind === "lig" && rule.op !== 0) continue;
    for (const left of codes(rule.left)) {
      for (const right of codes(rule.right)) {
        if (rule.kind === "kern") ligKerns.push(["kern", left, right, rule.kern]);
        else {
          const ligature = codes(rule.ligature)[0];
          if (ligature !== undefined) ligKerns.push(["lig", left, right, ligature]);
        }
      }
    }
  }
  const param = (index: number) => tfm.params[index] ?? 0;
  const fontdimen: GeneratedTexFontDimensions = {
    slant: param(0), space: param(1), stretch: param(2), shrink: param(3), xheight: param(4), quad: param(5),
    ...(tfm.params.length > 6 ? { extraspace: param(6) } : {}),
    ...Object.fromEntries(tfm.params.slice(7).map((value, index) => [`param${index + 8}`, value])),
  };
  return {
    family: tfm.family,
    codingScheme: tfm.codingScheme,
    checksum: tfm.checksum.toString(8),
    designSize: tfm.designSize,
    source: { kind: "tfm", name },
    fontdimen,
    chars,
    ligKerns,
    ...(options.unicode === true ? { ligKernEncoding: "unicode" as const } : {}),
    ...(tfm.boundaryChar !== undefined && codes(tfm.boundaryChar)[0] !== undefined ? { boundaryChar: codes(tfm.boundaryChar)[0] } : {}),
  };
}
