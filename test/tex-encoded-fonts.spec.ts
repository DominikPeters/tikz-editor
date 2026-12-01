import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  encodedTexFont,
  encodedTexFontFace,
  loadAllEncodedTexFonts,
  transformTexGlyphPath,
  type EncodedTexFontEncoding,
  type EncodedTexFontSeries,
  type EncodedTexFontShape,
} from "../packages/core/src/text/tex/fonts/encoded-fonts.js";
import { loadTexGlyphOutlines, texGlyphOutline } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { texEncodingSlotCodes } from "../packages/core/src/text/tex/fonts/tex-files/encodings.js";
import { readTfm } from "../packages/core/src/text/tex/fonts/tex-files/tfm.js";
import { computerModernTexMetricProvider, texLength } from "../packages/core/src/text/tex/index.js";

// pdfLaTeX with \usepackage[T1,T2A]{fontenc}\usepackage[utf8]{inputenc}:
// \fontsize{size}{size}\usefont{enc}{family}{series}{shape}\setbox0\hbox{text}
// then \fontname\font and \the\wd0 (TeX Live 2023, cm-super 0.3.4, LH 3.5).
const TEX_WIDTHS: readonly {
  readonly font: readonly [EncodedTexFontEncoding, "cmr" | "cmss" | "cmtt", EncodedTexFontSeries, EncodedTexFontShape, number];
  readonly face: string;
  readonly text: string;
  readonly widthPt: number;
  /** Measured in a beamer document (beamerbasefont.sty's own T1/cmss shapes). */
  readonly beamer?: true;
}[] = [
  { font: ["T2A", "cmss", "m", "n", 10.95], face: "lass1095", text: "Привет", widthPt: 33.97252 },
  { font: ["T2A", "cmss", "m", "n", 10.95], face: "lass1095", text: "Съешь же ещё этих мягких французских булок", widthPt: 225.75868 },
  { font: ["T2A", "cmss", "bx", "n", 14.4], face: "lasx1440", text: "Заголовок слайда", widthPt: 130.28575 },
  { font: ["T2A", "cmss", "m", "it", 8], face: "lasi0800", text: "Тест курсив", widthPt: 44.26697 },
  { font: ["T2A", "cmr", "m", "n", 12], face: "larm1200", text: "Война и мир, AV Wa office", widthPt: 142.74567 },
  { font: ["T2A", "cmr", "m", "it", 10], face: "lati1000", text: "Курсив ffi", widthPt: 45.21893 },
  { font: ["T1", "cmss", "m", "n", 10.95], face: "ecss1095", text: "AVATAR Wolf office", widthPt: 91.84561 },
  { font: ["T1", "cmr", "m", "n", 10], face: "ecrm1000", text: "Ça été très « bien »", widthPt: 87.28424 },
  { font: ["T1", "cmr", "bx", "n", 17.28], face: "ecbx1728", text: "Huge Title", widthPt: 87.9391 },
  { font: ["T1", "cmtt", "m", "n", 9], face: "ectt0900", text: "verbatim code", widthPt: 61.41 },
  { font: ["T1", "cmss", "m", "n", 6], face: "ecss0600", text: "Tiny AVATAR office", widthPt: 59.44199, beamer: true },
  { font: ["T1", "cmss", "m", "it", 5], face: "ecsi0500", text: "Script italic", widthPt: 30.53828, beamer: true },
  { font: ["T1", "cmss", "bx", "n", 7], face: "ecsx0700", text: "Bold Wave", widthPt: 35.89143, beamer: true },
];

describe("T1 and T2A text fonts", () => {
  beforeAll(() => loadAllEncodedTexFonts());

  it.each(TEX_WIDTHS)("sets $text in $face as pdfLaTeX does", ({ font: [encoding, family, series, shape, size], face, text, widthPt, beamer }) => {
    expect(encodedTexFontFace(encoding, family, series, shape, size, beamer ? "beamer" : "standard")).toBe(face);
    const font = computerModernTexMetricProvider.resolveFont({ fontId: face, atPt: texLength(size) });
    expect(font.id).toBe(face);
    const words = text.split(" ");
    let width = (words.length - 1) * font.data.fontdimen.space * size;
    for (const word of words) {
      const run = computerModernTexMetricProvider.shapeText(word, font);
      expect(run.missingCharacters, word).toBeUndefined();
      width += run.width;
    }
    // TeX rounds each character's width to a scaled point (2^-16 pt).
    expect(Math.abs(width - widthPt)).toBeLessThan(text.length * 2 ** -16);
  });

  it("covers the characters each encoding has, as pdfLaTeX's utf8 input maps them", () => {
    const missing = (face: string, text: string) => [...text].filter(char => !encodedTexFont(face)?.chars[String(char.codePointAt(0))]).join("");
    const ascii = Array.from({ length: 0x7e - 0x21 + 1 }, (_, index) => String.fromCodePoint(0x21 + index)).join("");
    const punctuation = "–—‘’“”„«»";
    const russian = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя";
    for (const face of ["lass1095", "larm1000", "latt1000", "lasx1440"]) {
      expect(missing(face, ascii + punctuation + russian + "ЄІЇЎєіїў№"), face).toBe("");
    }
    for (const face of ["ecss1095", "ecrm1000", "ectt1000"]) {
      expect(missing(face, ascii + punctuation + "ÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸàâäçéèêëîïôöùûüÿßŒœ‚‹›"), face).toBe("");
    }
  });

  it("applies TFM ligatures and kerns under Unicode codes", () => {
    const font = computerModernTexMetricProvider.resolveFont({ fontId: "ecrm1000", atPt: texLength(10) });
    const glyphs = (text: string) => computerModernTexMetricProvider.shapeText(text, font).items
      .map(item => item.kind === "glyph" ? item.code : "kern");
    expect(glyphs("ffi")).toEqual([0xfb03]);
    expect(glyphs("AV")).toEqual([0x41, "kern", 0x56]);
    // T1's << ligature is the guillemet, as in TeX.
    expect(glyphs("<<")).toEqual([0xab]);
  });

  it("has the boundary character of the EC and LH TFMs, slot 23", async () => {
    const t1 = await texEncodingSlotCodes("T1");
    const t2a = await texEncodingSlotCodes("T2A");
    for (const face of ["ecss1095", "ecrm1000", "ectt1000", "ecsi0800"]) expect(encodedTexFont(face)?.boundaryChar, face).toBe(t1(23)[0]);
    for (const face of ["lass1095", "larm1000", "latt1000"]) expect(encodedTexFont(face)?.boundaryChar, face).toBe(t2a(23)[0]);
    const tfm = (file: string) => {
      try {
        const path = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim();
        return path ? readTfm(readFileSync(path)) : null;
      } catch {
        return null;
      }
    };
    for (const file of ["ecss1095.tfm", "ecrm1000.tfm", "larm1000.tfm"]) {
      const read = tfm(file);
      if (read) expect(read.boundaryChar, file).toBe(23);
    }
  });

  it("picks the nearest size NFSS has for sizes between its steps", () => {
    expect(encodedTexFontFace("T2A", "cmss", "m", "n", 11)).toBe("lass1095");
    expect(encodedTexFontFace("T2A", "cmss", "m", "n", 40)).toBe("lass3583");
    // t1cmss.fd sets 5-8pt in ecss0800 (loaded at the size asked for) in
    // the standard classes.
    expect(encodedTexFontFace("T1", "cmss", "m", "n", 6)).toBe("ecss0800");
  });

  it("takes Beamer's own T1/cmss shapes in a deck", () => {
    // beamerbasefont.sty declares T1/cmss with a face per size (\tiny is
    // ecss0600, as latex + dvitype show) and without small caps
    // ("Font shape `T1/cmss/m/sc' undefined, using `T1/cmss/m/n'"). Decks
    // used to take the standard classes' ecss0800 at 5-7pt.
    expect(encodedTexFontFace("T1", "cmss", "m", "n", 6, "beamer")).toBe("ecss0600");
    expect(encodedTexFontFace("T1", "cmss", "m", "n", 5, "beamer")).toBe("ecss0500");
    expect(encodedTexFontFace("T1", "cmss", "bx", "it", 7, "beamer")).toBe("ecso0700");
    expect(encodedTexFontFace("T1", "cmss", "m", "sc", 10.95, "beamer")).toBe("ecss1095");
    expect(encodedTexFontFace("T1", "cmss", "m", "sc", 10.95)).toBe("eccc1095");
    // T2A's .fd files, and T1's cmr and cmtt, choose alike in both.
    expect(encodedTexFontFace("T2A", "cmss", "m", "n", 6, "beamer")).toBe("lass0600");
    expect(encodedTexFontFace("T1", "cmtt", "m", "n", 6, "beamer")).toBe("ectt0800");
    expect(encodedTexFontFace("T1", "cmr", "m", "n", 6, "beamer")).toBe("ecrm0600");
  });

  it("draws each face from its master's outlines, fitted to the face", async () => {
    await loadTexGlyphOutlines(["lass1000", "lass1440", "lasi1000"]);
    const master = texGlyphOutline("lass1000", 0x41f);
    expect(master).toMatch(/^[Mm]/u);
    // A display size narrows the 10pt design to its own advance width.
    expect(texGlyphOutline("lass1440", 0x41f)).not.toBe(master);
    // The oblique face is the upright slanted by its slant (1/12 for cmss).
    const slant = encodedTexFont("lasi1000")?.fontdimen.slant ?? 0;
    expect(slant).toBeGreaterThan(0);
    expect(texGlyphOutline("lasi1000", 0x41f)).toBe(transformTexGlyphPath(master, 1, 1, slant));
  });

  it("maps paths linearly, turning vertical lines into slanted ones", () => {
    // Absolute H and V become relative from the current point.
    expect(transformTexGlyphPath("M1 -2h3v-4H1V0z", 2, 1, 0)).toBe("M2 -2h6v-4h-6v6z");
    expect(transformTexGlyphPath("m1 -2v-4", 1, 1, 0.5)).toBe("m2 -2l2 -4");
  });
});
