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
/** ot1enc.def's composites onto the dotless i (\`i, \'i, \^i, \"i; \.i is ı itself). */
const DOTLESS_I_ACCENTS = new Set([0x300, 0x301, 0x302, 0x308]);
const DOTLESS_I = 0x131;

/** The letters given accents: Latin-1 and Latin Extended-A. */
const CANDIDATES = Array.from({ length: 0x17f - 0xc0 + 1 }, (_, index) => 0xc0 + index);

export function withOt1Accents(loaded: TexFileFont, codes: (slot: number) => readonly number[]): TexFileFont {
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
    const accentSlot = OT1_ACCENT_SLOTS[mark];
    if (accentSlot === undefined) continue;
    const base = letter === 0x69 && DOTLESS_I_ACCENTS.has(mark) ? DOTLESS_I : letter;
    const accentCode = codes(accentSlot)[0];
    const baseMetric = metric(base);
    const accentMetric = metric(accentCode);
    if (!baseMetric || !accentMetric || accentCode === undefined) continue;
    const a = accentMetric.width ?? 0;
    const w = baseMetric.width ?? 0;
    const h = baseMetric.height ?? 0;
    let dx: number;
    let raise: number;
    if (code === 0xc5) {
      // \r{A}: \rlap{\raise.67\dimen@\hbox{\char23}}A, \dimen@ = \ht of `!` - 1ex.
      dx = 0;
      raise = .67 * ((metric(0x21)?.height ?? x) - x);
    } else if (mark === 0x327 && h !== x) {
      // \ooalign{\unhbox\z@\crcr\hidewidth\char24\hidewidth}: centred, not raised.
      dx = (w - a) / 2;
      raise = 0;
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
      ...(baseMetric.italicCorrection !== undefined ? { italicCorrection: baseMetric.italicCorrection } : {}),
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
        path = translateSvgPath(loaded.outline(composite.accent), composite.dx * 10, -composite.raise * 10) + loaded.outline(composite.base);
        drawn.set(code, path);
      }
      return path;
    },
  };
}

/** Moves an absolute path (M, L, C, Z, as type1PathToSvg writes them) by (dx, dy). */
function translateSvgPath(path: string, dx: number, dy: number): string {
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
