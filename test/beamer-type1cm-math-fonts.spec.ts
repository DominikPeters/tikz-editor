import { describe, expect, it } from "vitest";

import { scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { beamerLoadsType1cm } from "../packages/core/src/beamer/poster.js";
import { createBeamerProjectFiles, withBeamerProjectFiles } from "../packages/core/src/beamer/project-files.js";
import { createBeamerTexMathFontProfile } from "../packages/core/src/beamer/theme/font.js";
import { resolveBeamerTheme } from "../packages/core/src/beamer/theme/resolve.js";
import type { BeamerThemeFont } from "../packages/core/src/beamer/theme/types.js";
import {
  luaLatexAmsMathFontProfile,
  luaLatexAmsType1cmMathFontProfile,
  type TexMathFontFamily,
  type TexMathFontProfile,
} from "../packages/core/src/text/tex/math/font-profile.js";
import { texLength } from "../packages/core/src/text/tex/coordinates.js";
import { layoutTexMathList, parseTexMath } from "../packages/core/src/text/tex/math/index.js";

// LuaLaTeX probes (TeX Live 2026; artifacts/poster-fixes/type1cm/probe-body.tex):
// \fontname\textfont<fam> after \fontsize{X}{X}\selectfont in a beamer frame,
// with and without type1cm (directly and through beamerposter, identical).
// type1cm v0.04 declares `<a-b>` ranges, a <= size < b, scaled to the size;
// LaTeX's stock .fd files have discrete sizes and substitute the nearest.
const TYPE1CM_TEXT: Record<number, Record<TexMathFontFamily, string>> = {
  8.53: { operators: "cmr8", letters: "cmmi8", symbols: "cmsy8", extension: "cmex10", amsSymbolsA: "msam7", amsSymbolsB: "msbm7" },
  8.71: { operators: "cmr8", letters: "cmmi8", symbols: "cmsy8", extension: "cmex10", amsSymbolsA: "msam7", amsSymbolsB: "msbm7" },
  9.6: { operators: "cmr9", letters: "cmmi9", symbols: "cmsy9", extension: "cmex10", amsSymbolsA: "msam7", amsSymbolsB: "msbm7" },
  11.8: { operators: "cmr10", letters: "cmmi10", symbols: "cmsy10", extension: "cmex10", amsSymbolsA: "msam10", amsSymbolsB: "msbm10" },
  16: { operators: "cmr12", letters: "cmmi12", symbols: "cmsy10", extension: "cmex10", amsSymbolsA: "msam10", amsSymbolsB: "msbm10" },
};
// Beamer's sans operators (OT1/cmss/m/n) at the same sizes.
const TYPE1CM_SANS: Record<number, string> = { 8.53: "cmss8", 8.71: "cmss8", 9.6: "cmss9", 11.8: "cmss10", 16: "cmss12" };
// Stock .fd designs at those sizes, where the editor already agrees with TeX.
const STOCK_TEXT: Record<number, Partial<Record<TexMathFontFamily, string>>> = {
  8.53: { letters: "cmmi9", symbols: "cmsy9", amsSymbolsA: "msam10" },
  8.71: { letters: "cmmi9", symbols: "cmsy9", amsSymbolsA: "msam10" },
  9.6: { letters: "cmmi10", symbols: "cmsy10", amsSymbolsA: "msam10" },
  11.8: { letters: "cmmi12", symbols: "cmsy10", amsSymbolsA: "msam10" },
  16: { letters: "cmmi12", symbols: "cmsy10", amsSymbolsA: "msam10" },
};
const STOCK_SANS: Record<number, string> = { 8.53: "cmss9", 8.71: "cmss9", 9.6: "cmss10" };

const resolve = (profile: TexMathFontProfile, family: TexMathFontFamily, style: "text" | "script", baseAtPt: number, symbolText?: string) =>
  profile.resolveMathFont({ family, style, baseAtPt: texLength(baseAtPt), ...(symbolText !== undefined ? { symbolText } : {}) });

const role = (overrides: Partial<BeamerThemeFont> = {}): BeamerThemeFont =>
  ({ family: "sans", series: "medium", shape: "upright", sizePt: 10, lineHeightPt: 12, ...overrides });

describe("type1cm Computer Modern math sizes", () => {
  it.each(Object.keys(TYPE1CM_TEXT).map(Number))("chooses type1cm's design at %s pt and scales it there", (size) => {
    for (const [family, fontId] of Object.entries(TYPE1CM_TEXT[size]) as [TexMathFontFamily, string][]) {
      const font = resolve(luaLatexAmsType1cmMathFontProfile, family, "text", size);
      expect([family, font.id]).toEqual([family, fontId]);
      expect(font.atPt).toBeCloseTo(size, 6);
    }
  });

  it.each(Object.keys(STOCK_TEXT).map(Number))("keeps the stock .fd designs at %s pt without type1cm", (size) => {
    for (const [family, fontId] of Object.entries(STOCK_TEXT[size]) as [TexMathFontFamily, string][]) {
      expect([family, resolve(luaLatexAmsMathFontProfile, family, "text", size).id]).toEqual([family, fontId]);
    }
  });

  it("selects script fonts at undeclared sizes from 0.7 of the text size", () => {
    // \fontsize{12.19}: \sf@size 8.53296 (cmsy8, cmmi8, cmex10, msam7);
    // \fontsize{12.44}: 8.70796. Without type1cm TeX takes cmsy9 / cmmi9.
    for (const [base, scriptPt] of [[12.19, 8.53296], [12.44, 8.70796]] as const) {
      const symbols = resolve(luaLatexAmsType1cmMathFontProfile, "symbols", "script", base);
      expect(symbols.id).toBe("cmsy8");
      expect(symbols.atPt).toBeCloseTo(scriptPt, 3);
      expect(resolve(luaLatexAmsType1cmMathFontProfile, "letters", "script", base).id).toBe("cmmi8");
      const extension = resolve(luaLatexAmsType1cmMathFontProfile, "extension", "script", base);
      expect([extension.id, extension.atPt]).toEqual(["cmex10", symbols.atPt]);
      expect(resolve(luaLatexAmsType1cmMathFontProfile, "amsSymbolsA", "script", base).id).toBe("msam7");
      expect(resolve(luaLatexAmsMathFontProfile, "symbols", "script", base).id).toBe("cmsy9");
      expect(resolve(luaLatexAmsMathFontProfile, "letters", "script", base).id).toBe("cmmi9");
    }
  });

  it("uses type1cm's cmss ranges for Beamer's sans operators", () => {
    const type1cm = createBeamerTexMathFontProfile(role({ computerModernSizes: "type1cm" }));
    const stock = createBeamerTexMathFontProfile(role());
    for (const [size, fontId] of Object.entries(TYPE1CM_SANS)) {
      expect([size, resolve(type1cm, "operators", "text", Number(size), "+").id]).toEqual([size, fontId]);
    }
    for (const [size, fontId] of Object.entries(STOCK_SANS)) {
      expect([size, resolve(stock, "operators", "text", Number(size), "+").id]).toEqual([size, fontId]);
    }
    // The poster fuzzer's cases: script operators at 8.533 pt, and 17.241 pt text.
    expect(resolve(type1cm, "operators", "script", 12.19, "+").id).toBe("cmss8");
    expect(resolve(type1cm, "operators", "text", 17.241, "+").id).toBe("cmss17");
    expect(resolve(type1cm, "symbols", "text", 8.71).id).toBe("cmsy8");
    expect(resolve(type1cm, "letters", "text", 8.71, "\\alpha").id).toBe("cmmi8");
  });

  it("uses type1cm's bold cmmib and cmbsy ranges", () => {
    // OML/cmm/b/it and OMS/cmsy/b/n: 8.53 and 9.6 pt -> cmmib7 / cmbsy7, 11.8 pt -> 10.
    const designs = (profile: TexMathFontProfile, size: number) => {
      const parsed = parseTexMath(String.raw`\boldsymbol{\alpha\infty}`);
      expect(parsed.diagnostics).toEqual([]);
      const layout = layoutTexMathList(parsed.list, { fontProfile: profile, baseAtPt: texLength(size) });
      expect(layout.supported).toBe(true);
      return [...new Set(JSON.stringify(layout, (key, value: unknown) => key === "data" ? undefined : value).match(/"(cmmib|cmbsy)\d+"/gu))].sort();
    };
    expect(designs(luaLatexAmsType1cmMathFontProfile, 8.53)).toEqual(['"cmbsy7"', '"cmmib7"']);
    expect(designs(luaLatexAmsType1cmMathFontProfile, 9.6)).toEqual(['"cmbsy7"', '"cmmib7"']);
    expect(designs(luaLatexAmsType1cmMathFontProfile, 11.8)).toEqual(['"cmbsy10"', '"cmmib10"']);
  });
});

const files = (entries: Record<string, string>) => createBeamerProjectFiles(new Map(Object.entries(entries)), JSON.stringify(entries));
const deck = (preamble: string) => String.raw`\documentclass{beamer}
${preamble}
\begin{document}
\begin{frame}$x_{i=1}$\end{frame}
\end{document}`;

describe("type1cm detection", () => {
  it("finds type1cm loaded directly, through beamerposter or through a local theme", () => {
    const cases: [string, Record<string, string>, boolean][] = [
      ["", {}, false],
      [String.raw`\usepackage{amsmath}`, {}, false],
      [String.raw`\usepackage{type1cm}`, {}, true],
      [String.raw`\usepackage{amsmath,type1cm}`, {}, true],
      [String.raw`\usepackage[size=a1]{beamerposter}`, {}, true],
      [String.raw`\usetheme{lab}`, { "beamerthemelab.sty": String.raw`\RequirePackage{type1cm}` }, true],
      [String.raw`\usetheme{lab}`, { "beamerthemelab.sty": String.raw`\RequirePackage{xcolor}` }, false],
      [String.raw`\usepackage{lab}`, { "lab.sty": String.raw`\RequirePackage[size=a0]{beamerposter}` }, true],
      [String.raw`{\usepackage{type1cm}}`, {}, false],
    ];
    for (const [preamble, entries, expected] of cases) {
      const document = withBeamerProjectFiles(scanBeamerDocument(deck(preamble)), files(entries));
      expect([preamble, entries, beamerLoadsType1cm(document)]).toEqual([preamble, entries, expected]);
      const theme = resolveBeamerTheme(document);
      expect([preamble, theme.fonts["normal-text"].computerModernSizes]).toEqual([preamble, expected ? "type1cm" : undefined]);
      expect([preamble, theme.fonts["block-body"].computerModernSizes]).toEqual([preamble, expected ? "type1cm" : undefined]);
    }
  });
});
