import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument, resolveBeamerTheme, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { beamerMathFontPackageDiagnostics, createBeamerTexMathFontProfile } from "../packages/core/src/beamer/theme/font.js";
import { renderTikzToSvgAsync } from "../packages/core/src/render/index.js";
import { bbmTexFont, loadAllBbmTexFonts } from "../packages/core/src/text/tex/fonts/bbm-fonts.js";
import { loadTexGlyphOutlines, settleTexGlyphOutlineLoads, texGlyphOutline, withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { loadTexFileFont, texFileFontId } from "../packages/core/src/text/tex/fonts/tex-file-fonts.js";
import { setTexFontFileSource } from "../packages/core/src/text/tex/fonts/tex-files/source.js";
import {
  computerModernTexMetricProvider,
  createTexDerivedInlineMathBoxProvider,
  layoutSimpleTexParagraph,
  layoutTexMathList,
  luaLatexAmsMathFontProfile,
  luaLatexAmsType1cmMathFontProfile,
  parseTexMath,
  texLength,
  type TexMathFontProfile,
  type TexMathGlyphLayoutItem,
  type TexMathHListItem,
} from "../packages/core/src/text/tex/index.js";
import { scanTexMathFontPackageUses, texMathFontPackagesFromUses, withTexMathFontPackages } from "../packages/core/src/text/tex/math/package-fonts.js";
import { boldMathVersion } from "../packages/core/src/text/tex/math/layout.js";
import { isLazyMetricTexFontId, lazyMetricTexFontStandIn, loadLazyMetricTexFont } from "../packages/core/src/text/tex/fonts/lazy-metric-fonts.js";

// bbm (\mathbbm, vendored traced outlines), dsfont (\mathds), bbold (\mathbb)
// and pifont (\ding, \Pisymbol), the last three read from a TeX installation.
// Expected values are pdfLaTeX's (TeX Live 2023): \wd of the formula's box
// and the glyph positions latex + dvitype shows.
function texFile(file: string): Uint8Array | null {
  try {
    const path = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim();
    return path ? readFileSync(path) : null;
  } catch {
    return null;
  }
}

const files = { read: (file: string) => Promise.resolve(texFile(file)) };
const haveFonts = ["dsrom10.tfm", "dsss10.pfb", "bbold10.tfm", "bbold10.pfb", "pzdr.tfm", "uzdr.pfb", "psyr.tfm", "pdftex.map"].every(file => texFile(file) !== null);

interface PlacedGlyph { readonly font: string; readonly code: number; readonly x: number }

function placedGlyphs(items: readonly TexMathHListItem[], dx = 0): PlacedGlyph[] {
  return items.flatMap((item) => {
    if (item.kind === "glyph") return [{ font: item.fontId, code: item.code, x: dx + item.x }];
    if (item.kind === "hlist") return placedGlyphs(item.items, dx + item.x);
    return [];
  });
}

function layout(source: string, sizePt = 10, fontProfile: TexMathFontProfile = luaLatexAmsMathFontProfile, piSymbolsAsText = false) {
  const parsed = parseTexMath(source, { piSymbolsAsText });
  expect(parsed.diagnostics).toEqual([]);
  const result = layoutTexMathList(parsed.list, { fontProfile, baseAtPt: sizePt });
  expect(result.supported).toBe(true);
  return { width: result.hlist?.width ?? 0, glyphs: placedGlyphs(result.hlist?.items ?? []) };
}

afterEach(() => setTexFontFileSource(null));

describe("loading a bbm font", () => {
  it("sets its characters in a Computer Modern stand-in until it has loaded", async () => {
    // Runs before anything loads the bbm fonts (they load once per process).
    expect(computerModernTexMetricProvider.resolveFont({ fontId: "bbmss17", atPt: texLength(20.74) }).id).toBe("cmss10");
    await settleTexGlyphOutlineLoads();
    expect(computerModernTexMetricProvider.resolveFont({ fontId: "bbmss17", atPt: texLength(20.74) }).id).toBe("bbmss17");
  });
});

describe("bbm's vendored fonts", () => {
  beforeAll(() => loadAllBbmTexFonts());

  it("reads each design's TFM", () => {
    expect(bbmTexFont("bbm10")).toMatchObject({ designSize: 10, source: { kind: "tfm", name: "bbm10" } });
    // ()12[]A-Za-z, as in every bbm font.
    expect(Object.keys(bbmTexFont("bbm5")?.chars ?? {})).toHaveLength(58);
    expect(bbmTexFont("bbm10")?.chars["49"]?.width).toBeCloseTo(0.602778, 6);
  });

  it("draws traced outlines, and the 10pt design scaled for the other sans and typewriter sizes", async () => {
    await loadTexGlyphOutlines(["bbm10", "bbm5", "bbmss8", "bbmss10"]);
    expect(texGlyphOutline("bbm10", 49)).toMatch(/^m[-\d.]+ [-\d.]+c/u);
    expect(texGlyphOutline("bbm5", 82)).not.toBe(texGlyphOutline("bbm10", 82));
    const master = texGlyphOutline("bbmss10", 82);
    const scaled = texGlyphOutline("bbmss8", 82);
    expect(master).not.toBe("");
    expect(scaled).not.toBe(master);
  });

  it.each([
    // \wd and dvitype positions from pdfLaTeX.
    [String.raw`\mathbbm{1}_{A}`, 10, 12.54169, [["bbm10", 49, 0], ["cmmi7", 65, 6.02777]]],
    [String.raw`\mathbbm{1}_{\mathbbm{1}_{\mathbbm{1}}}`, 10, 15.6945, [["bbm10", 49, 0], ["bbm7", 49, 6.02777], ["bbm5", 49, 10.73614]]],
    [String.raw`\mathbbmss{R}\mathbbmtt{R}`, 10, 12.59718, [["bbmss10", 82, 0], ["bbmtt10", 82, 7.34724]]],
    [String.raw`\mathbbmss{R}_{\mathbbmtt{R}_{\mathbbmss{1}}}`, 10, 15.22578, [["bbmss10", 82, 0], ["bbmtt8", 82, 7.34724], ["bbmss8", 49, 11.06604]]],
    [String.raw`\mathbbm{1}_{A}`, 12, 13.88057, [["bbm12", 49, 0], ["cmmi8", 65, 7.0138]]],
    [String.raw`\mathbbm{1}_{A}`, 14.4, 16.4166, [["bbm12", 49, 0], ["cmmi10", 65, 8.41658]]],
    // ubbm.fd's sizes: 11pt substitutes 10.95, 30pt substitutes 24.88 (bbm17).
    [String.raw`\mathbbm{Z}`, 11, 7.8171, [["bbm10", 90, 0]]],
    [String.raw`\mathbbm{Z}`, 30, 16.00981, [["bbm17", 90, 0]]],
  ] as const)("lays out %s at %spt as pdfLaTeX", (source, size, width, glyphs) => {
    const result = layout(source, size);
    expect(result.width).toBeCloseTo(width, 4);
    expect(result.glyphs.map(glyph => [glyph.font, glyph.code])).toEqual(glyphs.map(([font, code]) => [font, code]));
    result.glyphs.forEach((glyph, index) => expect(glyph.x).toBeCloseTo(glyphs[index]?.[2] ?? Number.NaN, 4));
  });

  it("leaves out a character bbm lacks, as TeX does, and keeps symbols in their math fonts", () => {
    expect(layoutTexMathList(parseTexMath(String.raw`\mathbbm{3}`).list).supported).toBe(false);
    expect(layout(String.raw`\mathbbm{A+(B)}`).glyphs.map(glyph => glyph.font)).toEqual(["bbm10", "cmr10", "cmr10", "bbm10", "cmr10"]);
  });

  it.each([
    // \boldmath: ubbm.fd's U/bbm/bx/n (bbmbx5-10, 12) and ubbmss.fd's
    // U/bbmss/bx/n (bbmssbx10); \mathbbmtt has no bold version. \wd and
    // dvitype positions from pdfLaTeX. The preview set the regular designs.
    [String.raw`\mathbbm{R}_{\mathbbm{N}_{\mathbbm{1}}}\mathbbmss{Q}\mathbbmtt{T}`, 10, 37.45816,
      [["bbmbx10", 82, 0], ["bbmbx7", 78, 9.70827], ["bbmbx5", 49, 17.47214], ["bbmssbx10", 81, 22.7915], ["bbmtt10", 84, 32.20821]]],
    [String.raw`\mathbbm{R}_{\mathbbm{N}}\mathbbmss{Q}_{\mathbbmss{Q}}`, 12, 39.6807,
      [["bbmbx12", 82, 0], ["bbmbx8", 78, 11.34723], ["bbmssbx10", 81, 20.34727], ["bbmssbx10", 81, 31.64732]]],
  ] as const)("lays out %s at %spt in the bold math version as pdfLaTeX", (source, size, width, glyphs) => {
    const result = layout(source, size, boldMathVersion(luaLatexAmsMathFontProfile, texLength(size)));
    expect(result.width).toBeCloseTo(width, 4);
    expect(result.glyphs.map(glyph => [glyph.font, glyph.code])).toEqual(glyphs.map(([font, code]) => [font, code]));
    result.glyphs.forEach((glyph, index) => expect(glyph.x).toBeCloseTo(glyphs[index]?.[2] ?? Number.NaN, 4));
  });
});

describe("LaTeX's math alphabets", () => {
  it.each([
    // ot1cmr.fd and ot1cmtt.fd choose a design by size (cmti8 and cmbx6 at
    // 12pt's script sizes, cmbx9 at 9pt), not the 10pt article's
    // script-style designs (cmti7, cmbx7, cmbx5) the preview used.
    [String.raw`\mathit{a}_{\mathit{b}_{\mathit{c}}}\mathrm{d}_{\mathrm{e}_{\mathrm{f}}}\mathbf{g}_{\mathbf{h}_{\mathbf{k}}}\mathtt{m}_{\mathtt{n}}`, 12, 57.11299, false,
      [["cmti12", 0], ["cmti8", 6.00005], ["cmti7", 9.95006], ["cmr12", 14.51019], ["cmr8", 21.0379], ["cmr6", 24.81573],
        ["cmbx12", 28.60736], ["cmbx8", 35.35736], ["cmbx6", 40.80185], ["cmtt12", 46.18793], ["cmtt8", 52.36293]]],
    [String.raw`\mathit{a}\mathbf{g}_{\mathbf{h}_{\mathbf{k}}}\mathtt{m}`, 9, 25.08803, false,
      [["cmti9", 0], ["cmbx9", 5.4341], ["cmbx6", 10.75903], ["cmbx5", 15.3701], ["cmtt9", 20.36308]]],
    // fontmath.ltx's bold version: \mathit is cmbxti10, \mathrm cmbx,
    // \mathsf cmssbx10; amsfonts' bold \mathfrak eufb, \mathcal cmbsy.
    [String.raw`\mathit{a}_{\mathit{b}}\mathrm{d}_{\mathrm{e}}\mathsf{h}\mathcal{L}\mathfrak{G}`, 10, 44.48909, true,
      [["cmbxti10", 0], ["cmbxti10", 5.91104], ["cmbx10", 10.68683], ["cmbx7", 17.07568], ["cmssbx10", 21.72221], ["cmbsy10", 27.33334], ["eufb10", 35.21524]]],
  ] as const)("sets %s at %spt as pdfLaTeX", (source, size, width, bold, glyphs) => {
    const result = layout(source, size, bold ? boldMathVersion(luaLatexAmsMathFontProfile, texLength(size)) : luaLatexAmsMathFontProfile);
    // Within 5sp: eleven glyphs' widths, each rounded to TeX's scaled points.
    expect(Math.abs(result.width - width)).toBeLessThan(1e-4);
    expect(result.glyphs.map(glyph => glyph.font)).toEqual(glyphs.map(([font]) => font));
    result.glyphs.forEach((glyph, index) => expect(Math.abs(glyph.x - (glyphs[index]?.[1] ?? Number.NaN))).toBeLessThan(1e-4));
  });

  it.each([
    // The bold version's letters and symbols are omlcmm.fd's OML/cmm/b/it and
    // omscmsy.fd's OMS/cmsy/b/n: gen*cmmib and gen*cmbsy at 5-9pt, cmmib10
    // and cmbsy10 from 10pt. The preview set 8 and 9pt in cmmib7/cmbsy7 and
    // cmmib10, 6pt in cmmib5, and text style below 10pt in cmmib10.
    // pdfLaTeX's \wd and latex + dvitype positions.
    [String.raw`x_{\alpha_{\beta}}\mathcal{B}_{\mathcal{C}_{\mathcal{D}}}\in_{\in}`, 10.95, true, 59.80446,
      [["cmmib10", 120, 0], ["cmmib8", 11, 7.21634], ["cmmib6", 12, 13.71547], ["cmbsy10", 66, 19.67242], ["cmbsy8", 67, 27.8613],
        ["cmbsy6", 68, 33.11191], ["cmbsy10", 50, 44.37613], ["cmbsy8", 50, 52.77107]]],
    [String.raw`\mathcal{A}\alpha x_{y}`, 8, true, 25.0794,
      [["cmbsy8", 65, 0], ["cmmib8", 11, 7.85526], ["cmmib8", 120, 14.35439], ["cmmib6", 121, 19.94608]]],
    [String.raw`x\in\beta_{\gamma}`, 9, true, 30.4934,
      [["cmmib9", 120, 0], ["cmbsy9", 50, 9.06313], ["cmmib9", 12, 19.12134], ["cmmib6", 13, 25.21436]]],
    [String.raw`x\in\mathcal{L}`, 6, true, 20.83902, [["cmmib6", 120, 0], ["cmbsy6", 50, 7.10538], ["cmbsy6", 76, 15.10098]]],
    // amsbsy's \boldsymbol selects the bold version in the normal one.
    [String.raw`\boldsymbol{x_{\alpha_{\beta}}}\boldsymbol{\in}_{\boldsymbol{\in}}`, 12, false, 39.93103,
      [["cmmib10", 120, 0], ["cmmib8", 11, 7.90833], ["cmmib6", 12, 14.40746], ["cmbsy10", 50, 23.69769], ["cmbsy8", 50, 32.89764]]],
  ] as const)("sets bold math letters and symbols of %s at %spt in their designs by size", (source, size, bold, width, glyphs) => {
    const result = layout(source, size, bold ? boldMathVersion(luaLatexAmsMathFontProfile, texLength(size)) : luaLatexAmsMathFontProfile);
    expect(result.glyphs.map(glyph => [glyph.font, glyph.code])).toEqual(glyphs.map(([font, code]) => [font, code]));
    result.glyphs.forEach((glyph, index) => expect(Math.abs(glyph.x - (glyphs[index]?.[2] ?? Number.NaN))).toBeLessThan(1e-4));
    expect(Math.abs(result.width - width)).toBeLessThan(1e-4);
  });

  it("sets a lazily loaded bold design's stand-in until its metrics load", async () => {
    // cmmib8's metrics are a module of their own; the 7pt design stands in
    // until it has loaded, and the finished load makes renders stale.
    expect(isLazyMetricTexFontId("cmmib8")).toBe(true);
    await loadLazyMetricTexFont("cmmib8");
    expect(computerModernTexMetricProvider.resolveFont({ fontId: "cmmib8", atPt: texLength(8) }).id).toBe("cmmib8");
    expect(lazyMetricTexFontStandIn("cmmib8")).toBe("cmmib7");
    expect(lazyMetricTexFontStandIn("lmromandemi10-oblique")).toBe("lmromandemi10-regular");
  });

  it("takes type1cm's ranges, each design scaled to the size", () => {
    // pdfLaTeX with type1cm at \fontsize{11.5}: \wd 41.42828pt; cmti8, cmbx8
    // and cmtt8 at 8.04996pt, cmti7 and cmbx5 at 5.75pt (latex + dvitype).
    const result = layout(String.raw`\mathit{a}_{\mathit{b}_{\mathit{c}}}\mathbf{d}_{\mathbf{e}_{\mathbf{f}}}\mathtt{g}_{\mathtt{h}}`, 11.5, luaLatexAmsType1cmMathFontProfile);
    expect(Math.abs(result.width - 41.42828)).toBeLessThan(2e-4);
    const tex = [["cmti10", 0], ["cmti8", 5.87775], ["cmti7", 9.85242], ["cmbx10", 14.26422], ["cmbx8", 21.6114], ["cmbx5", 26.12836], ["cmtt10", 30.61424], ["cmtt8", 36.65169]] as const;
    expect(result.glyphs.map(glyph => glyph.font)).toEqual(tex.map(([font]) => font));
    result.glyphs.forEach((glyph, index) => expect(Math.abs(glyph.x - (tex[index]?.[1] ?? Number.NaN))).toBeLessThan(1e-4));
  });
});

describe("\\ding and \\Pisymbol", () => {
  it("parse the character number as \\char reads it", () => {
    for (const source of [String.raw`\ding{51}`, String.raw`\ding{'63}`, String.raw`\ding{"33}`, String.raw`\Pisymbol{pzd}{51}`]) {
      const parsed = parseTexMath(source, { piSymbolsAsText: true });
      expect(parsed.diagnostics).toEqual([]);
      expect(parsed.list.items[0]).toMatchObject({ kind: "atom", atomClass: "ord", nucleus: { kind: "alphabet", alphabet: "pzd",
        list: { items: [{ nucleus: { kind: "glyph", text: "3" } }] } } });
    }
    expect(parseTexMath(String.raw`\Pisymbol{psy}{97}`, { piSymbolsAsText: true }).list.items[0]).toMatchObject({ nucleus: { alphabet: "psy" } });
    expect(parseTexMath(String.raw`\ding{x}`).diagnostics).toHaveLength(1);
    expect(parseTexMath(String.raw`\Pisymbol{pzz}{1}`).diagnostics).toHaveLength(1);
  });

  it("set the character through its math code in math mode", () => {
    // {\Pifont{pzd}\char n}: the font switch leaves \fam alone, and the
    // braces make a subformula, which an ordinary character replaces.
    // pdfLaTeX: \wd 32.92947pt; \showbox has cmr 3, cmmi x, + boxed in an
    // ordinary atom (no binary spaces), cmmi y and a, ( boxed, and
    // "Missing character" for slot 200. The preview drew the dingbats.
    expect(parseTexMath(String.raw`\ding{51}`).list.items[0]).toMatchObject({ atomClass: "ord", nucleus: { kind: "glyph", text: "3" } });
    expect(parseTexMath(String.raw`\ding{43}`).list.items[0]).toMatchObject({ atomClass: "ord", nucleus: { kind: "list", list: { items: [{ atomClass: "bin", nucleus: { text: "+" } }] } } });
    const result = layout(String.raw`\ding{51}x\ding{43}y\Pisymbol{psy}{97}\ding{40}\ding{200}`);
    expect(result.width).toBeCloseTo(32.92947, 4);
    expect(result.glyphs.map(glyph => [glyph.font, glyph.code])).toEqual([["cmr10", 51], ["cmmi10", 120], ["cmr10", 43], ["cmmi10", 121], ["cmmi10", 97], ["cmr10", 40]]);
    // $a^{\ding{51}}$: \wd 9.77202pt, the 3 in cmr7.
    expect(layout(String.raw`a^{\ding{51}}`)).toMatchObject({ width: expect.closeTo(9.77202, 4), glyphs: [{ font: "cmmi10" }, { font: "cmr7", code: 51 }] });
    expect(parseTexMath(String.raw`\ding{39}`).diagnostics).toHaveLength(1);
    // \text's content is text: the dingbat (its stand-in without a TeX installation).
    expect(layout(String.raw`x\text{\ding{51}}`).glyphs.map(glyph => [glyph.font, glyph.code])).toEqual([["cmmi10", 120], ["msam10", 0x58]]);
  });

  it("without a TeX installation, draws a check mark, a cross or a bullet in their place", () => {
    expect(layout(String.raw`\ding{51}`, 10, luaLatexAmsMathFontProfile, true).glyphs).toEqual([{ font: "msam10", code: 0x58, x: 0 }]);
    expect(layout(String.raw`\ding{55}`, 10, luaLatexAmsMathFontProfile, true).glyphs).toEqual([{ font: "cmsy10", code: 2, x: 0 }]);
    expect(layout(String.raw`\ding{110}`, 10, luaLatexAmsMathFontProfile, true).glyphs).toEqual([{ font: "cmsy10", code: 15, x: 0 }]);
  });

  it.skipIf(!haveFonts)("sets Zapf Dingbats and Symbol as pdfLaTeX in text", async () => {
    setTexFontFileSource(files);
    await Promise.all(["pzdr", "psyr"].map(name => loadTexFileFont(texFileFontId(name, "U", "cmsy10", false))));
    expect(layout(String.raw`\ding{51}`, 10, luaLatexAmsMathFontProfile, true)).toMatchObject({ width: expect.closeTo(7.54999, 4), glyphs: [{ font: "tex:pzdr", code: 51 }] });
    expect(layout(String.raw`\ding{51}`, 12, luaLatexAmsMathFontProfile, true).width).toBeCloseTo(9.06, 4);
    expect(layout(String.raw`\Pisymbol{psy}{97}`, 10, luaLatexAmsMathFontProfile, true)).toMatchObject({ width: expect.closeTo(6.30998, 4), glyphs: [{ font: "tex:psyr", code: 97 }] });
    // a\ding{55}b: dvitype puts the cross at 5.00002pt and b at 10.71002pt.
    const paragraph = layoutSimpleTexParagraph(String.raw`a\ding{55}b`, { width: texLength(300), mathBoxProvider: createTexDerivedInlineMathBoxProvider() });
    const segments = paragraph.report?.lines[0]?.segments ?? [];
    expect(segments.map(segment => [segment.text, segment.x])).toEqual([
      ["a", expect.closeTo(0, 4)], [String.raw`\ding{55}`, expect.closeTo(5.00002, 4)], ["b", expect.closeTo(10.71002, 4)],
    ]);
  });
});

describe("dsfont and bbold", () => {
  it("scans the preamble: bbold's \\mathbb, dsfont's sans option", () => {
    const packages = (preamble: string) => texMathFontPackagesFromUses(scanTexMathFontPackageUses(preamble));
    expect(packages(String.raw`\usepackage{dsfont}\usepackage{bbm,pifont}`)).toBeNull();
    expect(packages(String.raw`\usepackage[sans]{dsfont}`)).toEqual({ dsfontSans: true });
    // amsfonts declares \mathbb only where it is undefined: bbold wins in either order.
    expect(packages(String.raw`\usepackage{bbold}\usepackage{amssymb}`)).toEqual({ bbold: true });
    expect(packages(String.raw`% \usepackage{bbold}`)).toBeNull();
  });

  it("without a TeX installation, draws AMS blackboard capitals and Roman for the rest", () => {
    expect(layout(String.raw`\mathds{R}\mathds{1}`).glyphs.map(glyph => [glyph.font, glyph.code])).toEqual([["msbm10", 82], ["cmr10", 49]]);
  });

  it.skipIf(!haveFonts)("sets \\mathds and bbold's \\mathbb as pdfLaTeX", async () => {
    setTexFontFileSource(files);
    const bbold = withTexMathFontPackages(luaLatexAmsMathFontProfile, { bbold: true });
    const sans = withTexMathFontPackages(luaLatexAmsMathFontProfile, { dsfontSans: true });
    // First renders set stand-ins and start the loads.
    layout(String.raw`\mathds{R}^n\mathds{Z}_{\mathds{Z}^{\mathds{Z}}}\mathds{1}`, 10);
    layout(String.raw`\mathds{1}`, 9);
    layout(String.raw`\mathds{1}`, 14.4);
    layout(String.raw`\mathds{R}`, 10, sans);
    layout(String.raw`\mathbb{1}_{\mathbb{R}}\mathbb{\Gamma}`, 10, bbold);
    layout(String.raw`\mathbb{N}_{\mathbb{N}_{\mathbb{N}}}`, 10, bbold);
    layout(String.raw`\mathbb{1}_{\mathbb{1}_{\mathbb{\Gamma}}}`, 12, bbold);
    await settleTexGlyphOutlineLoads();
    expect(layout(String.raw`\mathds{R}^n`)).toMatchObject({ width: expect.closeTo(13.36002, 4), glyphs: [{ font: "tex:dsrom10", code: 82 }, { font: "cmmi7", x: expect.closeTo(7.91669, 4) }] });
    expect(layout(String.raw`\mathds{1}\mathds{h}\mathds{k}`).width).toBeCloseTo(18.94447, 4);
    expect(layout(String.raw`\mathbbm{Z}_{\mathds{Z}^{\mathds{Z}}}`, 9).width).toBeCloseTo(16.33514, 4);
    expect(layout(String.raw`\mathbbm{1}_{A}\mathds{1}`, 14.4).width).toBeCloseTo(25.03316, 4);
    // [sans]: dvitype puts n at 7.0139pt; the box is 12.45723pt.
    expect(layout(String.raw`\mathds{R}^n`, 10, sans)).toMatchObject({ width: expect.closeTo(12.45723, 4), glyphs: [{ font: "tex:dsss10" }, { x: expect.closeTo(7.0139, 4) }] });
    // bbold: digits, Greek capitals (\Gamma is slot 0) and letters.
    expect(layout(String.raw`\mathbb{1}_{\mathbb{R}}\mathbb{\Gamma}`, 10, bbold)).toMatchObject({ width: expect.closeTo(17.11812, 4),
      glyphs: [{ font: "tex:bbold10", code: 49 }, { font: "tex:bbold7", code: 82 }, { font: "tex:bbold10", code: 0 }] });
    expect(layout(String.raw`\mathbb{N}_{\mathbb{N}_{\mathbb{N}}}`, 10, bbold).width).toBeCloseTo(18.33348, 4);
    expect(layout(String.raw`\mathbbm{1}_{\mathbbm{1}_{\mathbb{\Gamma}}}`, 12, bbold).glyphs).toEqual([
      { font: "bbm12", code: 49, x: 0 }, { font: "bbm8", code: 49, x: expect.closeTo(7.0138, 4) }, { font: "tex:bbold6", code: 0, x: expect.closeTo(12.06941, 4) },
    ]);
  });
});

describe("documents that load the packages", () => {
  const tikz = String.raw`\documentclass{standalone}
\usepackage{tikz,bbm,pifont,bbold}
\usepackage[sans]{dsfont}
\begin{document}
\begin{tikzpicture}
\node at (0,0) {$\mathbbm{1}_{A}$};
\node at (0,1) {$\mathds{R}^n$ and $\mathbb{1}$};
\node at (0,2) {\ding{51} done};
\end{tikzpicture}
\end{document}`;

  it("warns at the \\usepackage of each package whose fonts the preview cannot read", async () => {
    const result = await renderTikzToSvgAsync(tikz);
    expect(result.semantic.diagnostics.filter(diagnostic => diagnostic.code === "tex-font-unavailable").map(diagnostic => [tikz.slice(diagnostic.span?.from, diagnostic.span?.to), diagnostic.message])).toEqual([
      [String.raw`\usepackage{tikz,bbm,pifont,bbold}`, "The fonts of the package 'pifont' are not available to this preview, which reads them from a TeX installation; its symbols are drawn in a substitute font."],
      [String.raw`\usepackage{tikz,bbm,pifont,bbold}`, "The fonts of the package 'bbold' are not available to this preview, which reads them from a TeX installation; its symbols are drawn in a substitute font."],
      [String.raw`\usepackage[sans]{dsfont}`, "The fonts of the package 'dsfont' are not available to this preview, which reads them from a TeX installation; its symbols are drawn in a substitute font."],
    ]);
    // A package whose commands the picture does not use is not reported.
    expect((await renderTikzToSvgAsync(tikz.replace(String.raw`\ding{51}`, ""))).semantic.diagnostics.some(diagnostic => diagnostic.message.includes("'pifont'"))).toBe(false);
  });

  it.skipIf(!haveFonts)("sets node math in the fonts the preamble selects", async () => {
    setTexFontFileSource(files);
    const result = await withTexGlyphOutlines(() => renderTikzToSvgAsync(tikz));
    expect(result.semantic.diagnostics.filter(diagnostic => diagnostic.code?.startsWith("tex-font") === true)).toEqual([]);
    // bbold's 1 and dsfont's sans R are drawn from their Type 1 fonts.
    await loadTexGlyphOutlines(["tex:bbold10", "tex:dsss10", "tex:pzdr"]);
    const svg = result.svg.svg;
    for (const [font, code] of [["tex:bbold10", 49], ["tex:dsss10", 82], ["tex:pzdr", 51], ["bbm10", 49]] as const) {
      const outline = texGlyphOutline(font, code);
      expect(outline).not.toBe("");
      expect(svg).toContain(outline.slice(0, 24));
    }
  });

  const deck = (preamble: string, body: string) => String.raw`\documentclass{beamer}
${preamble}
\begin{document}
\begin{frame}{Title}
${body}
\end{frame}
\end{document}`;

  it("gives a deck's math the alphabets its preamble selects, and warns as in a picture", () => {
    const document = scanBeamerDocument(deck(String.raw`\usepackage{bbold}\usepackage[sans]{dsfont}`, String.raw`$\mathbb{1}\mathds{R}$`));
    const theme = resolveBeamerTheme(document);
    expect(theme.fonts["normal-text"].mathFontPackages).toEqual({ bbold: true, dsfontSans: true });
    expect(createBeamerTexMathFontProfile(theme.fonts["normal-text"]).mathFontPackages).toEqual({ bbold: true, dsfontSans: true });
    expect(beamerMathFontPackageDiagnostics(document).map(diagnostic => [diagnostic.code, document.source.slice(diagnostic.span?.from, diagnostic.span?.to)])).toEqual([
      ["beamer-font-unavailable", String.raw`\usepackage{bbold}`], ["beamer-font-unavailable", String.raw`\usepackage[sans]{dsfont}`],
    ]);
  });

  it.skipIf(!haveFonts)("sets a frame's symbols where LuaLaTeX does", async () => {
    setTexFontFileSource(files);
    const prepared = prepareBeamerDocument(deck(String.raw`\usepackage{bbm,bbold,pifont}
\usepackage[sans]{dsfont}`, String.raw`Set $\mathbbm{1}_{A}$ and $\mathds{R}^n$ and \ding{51} done.
\begin{itemize}
\item $\mathbb{1}_{\mathbb{N}} \in \mathbbm{R}$ \ding{55} \Pisymbol{psy}{97}
\end{itemize}
{\Large $\mathbbm{1}_{x}$ \ding{52}}`));
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.flatMap(line => line.glyphs);
    // dvilualatex + dvitype (the TFM fonts' glyphs; pdfLaTeX's differ only by its cmss text widths before them).
    for (const [font, code, x, y] of [
      ["msam10", 73, 36.36106, 130.75642], ["bbold10", 49, 50.35275, 132.00642], ["bbold8", 78, 56.43609, 133.70143],
      ["cmsy10", 50, 66.11668, 132.00642], ["bbm10", 82, 76.45831, 132.00642], ["pzdr", 55, 89.29049, 132.00642],
      ["psyr", 97, 99.18928, 132.00642], ["bbm12", 49, 28.45275, 148.60643], ["pzdr", 52, 47.63374, 148.60643],
    ] as const) {
      const glyph = glyphs.find(candidate => candidate.fontName === font && candidate.code === code && Math.abs(candidate.y - y) < 0.5);
      expect(glyph, `${font} ${code}`).toBeDefined();
      expect(Math.abs((glyph?.x ?? 0) - x)).toBeLessThan(1e-3);
      expect(Math.abs((glyph?.y ?? 0) - y)).toBeLessThan(1e-3);
    }
    expect(glyphs.filter(glyph => glyph.fontName === "dsss10" || glyph.fontName === "bbm10").map(glyph => [glyph.fontName, glyph.code]))
      .toEqual(expect.arrayContaining([["dsss10", 82], ["bbm10", 49]]));
  });

  it.skipIf(!haveFonts)("reports a font file the TeX installation lacks", async () => {
    setTexFontFileSource({ read: (file: string) => Promise.resolve(file === "pzdr.tfm" ? null : texFile(file)) });
    const document = scanBeamerDocument(deck(String.raw`\usepackage{pifont}`, String.raw`\ding{51}`));
    layout(String.raw`\ding{51}`, 10, luaLatexAmsMathFontProfile, true);
    await settleTexGlyphOutlineLoads();
    expect(beamerMathFontPackageDiagnostics(document).map(diagnostic => [diagnostic.code, diagnostic.message])).toEqual([
      ["beamer-font-files-missing", "Package 'pifont': pzdr.tfm not found in the TeX installation. Its symbols are drawn in a substitute font."],
    ]);
  });
});
