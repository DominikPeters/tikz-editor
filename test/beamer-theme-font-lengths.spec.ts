import { beforeAll, describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument, resolveBeamerTheme, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { loadAllEncodedTexFonts } from "../packages/core/src/text/tex/fonts/encoded-fonts.js";
import { withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";

// Theme lengths in em and ex are evaluated where the theme loads, in the
// normal (or frame title) font then: \usepackage[T1]{fontenc} before the
// theme makes them EC's quad and x-height, after it the TU Latin Modern
// font's. Expected values: \the of the theme's registers, latex (T1 before)
// and lualatex (fontenc after), TeX Live 2023.
const deck = (theme: string, fontencFirst: boolean) => String.raw`\documentclass{beamer}
${fontencFirst ? String.raw`\usepackage[T1]{fontenc}` : ""}
${theme}
${fontencFirst ? "" : String.raw`\usepackage[T1]{fontenc}`}
\begin{document}
\begin{frame}x\end{frame}
\end{document}`;

describe("Beamer theme lengths in em and ex", () => {
  beforeAll(loadAllEncodedTexFonts);

  it.each([
    [true, 7.30002],
    [false, 7.2927],
  ])("inmargin's 1.5ex margins (fontenc first: %s)", (fontencFirst, marginPt) => {
    const theme = resolveBeamerTheme(scanBeamerDocument(deck(String.raw`\useinnertheme{inmargin}`, fontencFirst)));
    expect(theme.dimensions.textMarginLeftPt).toBeCloseTo(marginPt, 4);
    expect(theme.dimensions.textMarginRightPt).toBeCloseTo(marginPt, 4);
    // \leftmarginii and \leftmarginiii, in em of the 10.95pt normal size.
    expect((theme.dimensions.listLeftMarginEmByDepth?.[1] ?? 0) * 10.95).toBeCloseTo(marginPt, 4);
  });

  it.each([
    // ecss1440's quad (13.72081pt) and x-height (6.2406pt); lmsans12 at 14.4pt.
    [true, 41.16243, 12.4812],
    [false, 43.19998, 12.7872],
  ])("sidebar's width and height in em and ex of the frame title font (fontenc first: %s)", (fontencFirst, widthPt, heightPt) => {
    const theme = resolveBeamerTheme(scanBeamerDocument(deck(String.raw`\useoutertheme[width=3em,height=2ex]{sidebar}`, fontencFirst)));
    expect(theme.dimensions.sidebarWidthLeft).toEqual({ kind: "absolute", valuePt: expect.closeTo(widthPt, 4) });
    expect(theme.templates.sidebar?.options).toMatchObject({ widthPt: expect.closeTo(widthPt, 4), headHeightPt: expect.closeTo(heightPt, 4) });
  });

  it.each([
    [true, 10.88002],
    [false, 10.95],
  ])("infolines' 1em margins (fontenc first: %s)", (fontencFirst, marginPt) => {
    const theme = resolveBeamerTheme(scanBeamerDocument(deck(String.raw`\useoutertheme{infolines}`, fontencFirst)));
    expect(theme.dimensions.textMarginLeftPt).toBeCloseTo(marginPt, 4);
    expect(theme.dimensions.textMarginRightPt).toBeCloseTo(marginPt, 4);
  });

  it("places infolines' footline date and page number with \\, of the footline font", async () => {
    // \, is .16667em of ecss0600 (quad 7.04443pt), not of its 6pt size: the
    // date was 0.17pt right of TeX's.
    const source = String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
\usetheme{Madrid}
\title{Talk}
\author{Ann}
\date{May 3, 2024}
\begin{document}
\begin{frame}[t]
Intro.
\end{frame}
\end{document}`;
    const render = await withTexGlyphOutlines(() => prepareBeamerDocument(source).renderFrame({ frameIndex: 0 }));
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines
      .flatMap(line => line.glyphs).filter(glyph => glyph.y > 250);
    expect(glyphs.map(glyph => String.fromCodePoint(glyph.code)).join("")).toBe("AnnTalkMay3,20241/1");
    // latex + dvitype: A, T, M, 3, 2, 1, /, 1.
    const tex = [54.71543, 175.71212, 278.64428, 293.50743, 301.33456, 345.93786, 350.6344, 355.33093];
    const at = [0, 3, 7, 10, 12, 16, 17, 18];
    at.forEach((index, k) => expect(Math.abs((glyphs[index]?.x ?? Number.NaN) - (tex[k] ?? Number.NaN))).toBeLessThan(1e-3));
  });
});
