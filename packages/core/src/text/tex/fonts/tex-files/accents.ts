import type { GeneratedTexCharMetric, GeneratedTexFont } from "../types.js";
import type { TexFileFont } from "./resolve.js";

/**
 * OT1 has no accented letters: LaTeX sets `é` (utf8 input reads it as
 * `\'e`) with TeX's \accent, as ot1enc.def declares (\DeclareTextAccent),
 * on the dotless ı for i. \accent puts the accent over the letter (TeX's
 * make_accent, tex.web §1123–1125) and kerns neither with its neighbours,
 * so the pair is one character here: the letter's width and italic
 * correction, the accent's height raised by the letter's height above the
 * x-height, no kerns or ligatures, and an outline of the accent placed as
 * TeX places it over the letter's. The cedilla is \accent24 for a letter of
 * height 1ex and otherwise centred below it (ot1enc.def's \c), and `Å` is
 * the ring raised by .67 of the `!`'s height above 1ex (its composite).
 *
 * T1 has most accented letters; the others (ā, ė, ǎ, ų, …) are \accent
 * constructions too (t1enc.def's \DeclareTextAccent slots 0–10), its cedilla
 * \accent11 or centred as OT1's, its ogonek \char12 at the letter's right
 * edge (\ooalign{\null#1\crcr\hidewidth\char12}). utf8 input reads ī, ĩ and
 * the like as the accent over the dotless \i.
 */
const OT1_ACCENT_SLOTS: Readonly<Record<number, number>> = {
  0x300: 18, // grave
  0x301: 19, // acute
  0x302: 94, // circumflex
  0x303: 126, // tilde
  0x304: 22, // macron
  0x306: 21, // breve
  0x307: 95, // dot above
  0x308: 127, // dieresis
  0x30a: 23, // ring
  0x30b: 125, // double acute
  0x30c: 20, // caron
  0x327: 24, // cedilla
};
const T1_ACCENT_SLOTS: Readonly<Record<number, number>> = {
  0x300: 0, 0x301: 1, 0x302: 2, 0x303: 3, 0x308: 4, 0x30b: 5, 0x30a: 6, 0x30c: 7, 0x306: 8, 0x304: 9, 0x307: 10, 0x327: 11, 0x328: 12,
};
/** Accents utf8 input and ot1enc.def's composites set over the letter i itself: the dot, the cedilla and the ogonek; the others go on ı. */
const DOTTED_I_ACCENTS = new Set([0x307, 0x327, 0x328]);
const DOTLESS_I = 0x131;

/** The letters given accents: Latin-1, Latin Extended-A and -B (ǎ, ǧ) and Latin Extended Additional (ẽ, ỳ). */
const CANDIDATES = [
  ...Array.from({ length: 0x24f - 0xc0 + 1 }, (_, index) => 0xc0 + index),
  ...Array.from({ length: 0x1eff - 0x1e00 + 1 }, (_, index) => 0x1e00 + index),
];

export function withOt1Accents(loaded: TexFileFont, codes: (slot: number) => readonly number[]): TexFileFont {
  return withTexAccents(loaded, codes, "OT1");
}

/** OT1's or T1's \accent constructions (above) for the letters the font lacks. */
export function withTexAccents(loaded: TexFileFont, codes: (slot: number) => readonly number[], encoding: "OT1" | "T1"): TexFileFont {
  const slots = encoding === "T1" ? T1_ACCENT_SLOTS : OT1_ACCENT_SLOTS;
  const font = loaded.font;
  const metric = (code: number | undefined): GeneratedTexCharMetric | undefined => code === undefined ? undefined : font.chars[String(code)];
  const x = font.fontdimen.xheight;
  const s = font.fontdimen.slant;
  const chars: Record<string, GeneratedTexCharMetric> = { ...font.chars };
  const composites = new Map<number, { readonly base: number; readonly accent: number; readonly dx: number; readonly raise: number }>();
  for (const code of CANDIDATES) {
    if (metric(code)) continue;
    const parts = [...String.fromCodePoint(code).normalize("NFD")].map(char => char.codePointAt(0) ?? 0);
    if (parts.length !== 2) continue;
    const [letter = 0, mark = 0] = parts;
    const accentSlot = slots[mark];
    if (accentSlot === undefined) continue;
    const base = letter === 0x69 && !DOTTED_I_ACCENTS.has(mark) ? DOTLESS_I : letter;
    const accentCode = codes(accentSlot)[0];
    const baseMetric = metric(base);
    const accentMetric = metric(accentCode);
    if (!baseMetric || !accentMetric || accentCode === undefined) continue;
    const a = accentMetric.width ?? 0;
    const w = baseMetric.width ?? 0;
    const h = baseMetric.height ?? 0;
    let dx: number;
    let raise: number;
    // \ooalign builds a box: \/ after it adds no italic correction.
    let boxed = false;
    if (code === 0xc5) {
      // \r{A}: \rlap{\raise.67\dimen@\hbox{\char23}}A, \dimen@ = \ht of `!` - 1ex.
      dx = 0;
      raise = .67 * ((metric(0x21)?.height ?? x) - x);
    } else if (mark === 0x328) {
      // T1's \k: \ooalign{\null#1\crcr\hidewidth\char12}, the ogonek at the letter's right edge.
      dx = w - a;
      raise = 0;
      boxed = true;
    } else if (mark === 0x327 && h !== x) {
      // \ooalign{\unhbox\z@\crcr\hidewidth\char24\hidewidth}: centred, not raised.
      dx = (w - a) / 2;
      raise = 0;
      boxed = true;
    } else {
      // make_accent: the accent is raised by h - x, and kerned by
      // (w - a)/2 + h t - x s (t and s are both the font's slant here).
      dx = (w - a) / 2 + h * s - x * s;
      raise = h - x;
    }
    const height = Math.max(h, (accentMetric.height ?? 0) + raise);
    const depth = Math.max(baseMetric.depth ?? 0, (accentMetric.depth ?? 0) - raise);
    chars[String(code)] = {
      code,
      ...(w !== 0 ? { width: w } : {}),
      ...(height !== 0 ? { height } : {}),
      ...(depth > 0 ? { depth } : {}),
      ...(baseMetric.italicCorrection !== undefined && !boxed ? { italicCorrection: baseMetric.italicCorrection } : {}),
    };
    composites.set(code, { base, accent: accentCode, dx, raise });
  }
  if (composites.size === 0) return loaded;
  const accented: GeneratedTexFont = { ...font, chars };
  const drawn = new Map<number, string>();
  return {
    font: accented,
    outline(code) {
      const composite = composites.get(code);
      if (!composite) return loaded.outline(code);
      let path = drawn.get(code);
      if (path === undefined) {
        // Outlines are at 10pt in TeX points, y down; metrics in units of the size.
        // A relative path's first moveto is absolute: as an M, it starts afresh after the accent.
        path = translateSvgPath(loaded.outline(composite.accent), composite.dx * 10, -composite.raise * 10) +
          loaded.outline(composite.base).replace(/^\s*m/u, "M");
        drawn.set(code, path);
      }
      return path;
    },
  };
}

/**
 * Moves a path by (dx, dy): every point of an absolute one (M, L, C, Z, as
 * type1PathToSvg writes them), the first moveto of a relative one (the
 * generated outlines), whose later points follow it.
 */
function translateSvgPath(path: string, dx: number, dy: number): string {
  if (/[mlhvcsqta]/u.test(path)) {
    return path.replace(/^\s*[mM]\s*([-+]?[\d.]+(?:e[-+]?\d+)?)[\s,]*([-+]?[\d.]+(?:e[-+]?\d+)?)/u,
      (_, x: string, y: string) => `M${format(Number(x) + dx)} ${format(Number(y) + dy)}`);
  }
  return path.replace(/([MLC])([^MLCZ]*)/gu, (_, command: string, values: string) => {
    const numbers = values.trim().split(/[\s,]+/u).filter(Boolean).map(Number);
    const moved = numbers.map((value, index) => format(value + (index % 2 === 0 ? dx : dy)));
    const pairs: string[] = [];
    for (let index = 0; index < moved.length; index += 2) pairs.push(`${moved[index] ?? "0"} ${moved[index + 1] ?? "0"}`);
    return `${command}${pairs.join(" ")}`;
  });
}

function format(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}
